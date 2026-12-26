# frozen_string_literal: true

require "base64"
require "digest"
require "json"
require "rubygems"

# Only values verified against GitHub release assets can enter the public cask.
def updated_cask(cask, tag, release, manifest)
  version = tag[/\Av(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)(?:\.\d+)?)?)\z/, 1]
  abort "Unsupported Desktop tag" unless version
  abort "Expected a published release for #{tag}" unless release["tag_name"] == tag &&
    release["draft"] == false && release["published_at"]

  digest = lambda do |name|
    matches = release.fetch("assets").select { |asset| asset["name"] == name }
    asset = matches.first
    abort "Missing or incomplete #{name}" unless matches.one? && asset["state"] == "uploaded" && asset["size"].positive?
    hash = asset.fetch("digest").to_s[/\Asha256:([0-9a-f]{64})\z/, 1]
    abort "Missing SHA-256 for #{name}" unless hash
    hash
  end

  abort "Invalid release manifest" unless digest.call("SHA256SUMS") == Digest::SHA256.hexdigest(manifest)
  hashes = %w[arm64 x64].map do |arch|
    name = "ZUFE-Thesis-Desktop-#{version}-mac-#{arch}.dmg"
    hash = digest.call(name)
    lines = manifest.lines.map(&:chomp).select { |line| line.end_with?(" #{name}", "*#{name}") }
    abort "Checksum mismatch for #{name}" unless lines.one? && lines.first.match?(/\A#{hash} [ *]#{Regexp.escape(name)}\z/)
    hash
  end

  pattern = /^  version "([^"]+)"\n  sha256 arm: +"([0-9a-f]{64})",\n +intel: "([0-9a-f]{64})"$/
  fields = cask.scan(pattern)
  abort "Unexpected cask format" unless fields.one?
  current, *old_hashes = fields.first
  abort "Refusing to downgrade #{current} to #{version}" if Gem::Version.new(version) < Gem::Version.new(current)

  if current == version
    abort "The published hashes changed for #{tag}" unless old_hashes == hashes
    return cask
  end

  cask.sub(pattern) do
    [%(  version "#{version}"), %(  sha256 arm:   "#{hashes.first}",), %(         intel: "#{hashes.last}")].join("\n")
  end
end

if __FILE__ == $PROGRAM_NAME
  tag = ARGV.fetch(0)
  release = JSON.parse(File.read("release.json"))
  blob = JSON.parse(File.read("cask.json"))
  cask = Base64.decode64(blob.fetch("content"))
  updated = updated_cask(cask, tag, release, File.binread("SHA256SUMS"))
  if updated == cask
    puts "The Homebrew cask already matches #{tag}."
  else
    request = {
      branch: "main", sha: blob.fetch("sha"), content: Base64.strict_encode64(updated),
      message: "chore(cask): update ZUFE Thesis Desktop to #{tag}"
    }
    File.write("update.json", JSON.generate(request))
    File.open(ENV.fetch("GITHUB_OUTPUT"), "a") { |file| file.puts "changed=true" }
  end
end
