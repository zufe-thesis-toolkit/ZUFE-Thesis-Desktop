const { createPublicKey, verify } = require('node:crypto');

const key = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAVZV4sJR30OsDyyl4BMXjuaHXkspoUXXKaEAf+McUB0c=', 'base64'),
  format: 'der',
  type: 'spki',
});
const suffixes = {
  'darwin-arm64': 'mac-arm64.dmg',
  'darwin-x64': 'mac-x64.dmg',
  'win32-x64': 'win-x64.exe',
};
const releases = 'https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases';
const feed = releases + '/latest/download/update.json';
const installer = (target, version) => 'ZUFE-Thesis-Desktop-' + version + '-' + suffixes[target];
const signedBytes = (release) => Buffer.from('ZUFE Thesis Desktop update v1\n' + JSON.stringify(release));

function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version))
    throw new Error('非正式版本号。');
  return version.split('.').map(Number);
}

function newer(candidate, current) {
  const remote = versionParts(candidate);
  const local = versionParts(current);
  const index = remote.findIndex((part, i) => part !== local[i]);
  return index >= 0 && remote[index] > local[index];
}

// Never accept a URL, an executable path or installer arguments from the feed.
function readManifest(bytes, target, publicKey = key) {
  if (!Object.hasOwn(suffixes, target) || bytes.length > 16384) throw new Error('不支持此更新。');
  const { release, signature } = JSON.parse(bytes.toString('utf8'));
  if (
    typeof signature !== 'string' ||
    !verify(null, signedBytes(release), publicKey, Buffer.from(signature, 'base64'))
  )
    throw new Error('更新签名无效。');
  const { version, files } = release;
  versionParts(version);
  const name = installer(target, version);
  const item = files[name];
  if (
    !Number.isSafeInteger(item?.size) ||
    item.size <= 0 ||
    item.size > 1024 ** 3 ||
    !/^[0-9a-f]{64}$/.test(item.sha256)
  )
    throw new Error('更新文件不完整。');
  return {
    version,
    name,
    size: item.size,
    sha256: item.sha256,
    url: releases + '/download/v' + version + '/' + name,
  };
}

module.exports = { feed, installer, signedBytes, readManifest, newer };
