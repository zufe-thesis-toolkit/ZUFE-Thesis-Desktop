#let defaults = (
  title: "", title-en: "", abstract-title: "", author: "",
  degree: "bachelor", report-style: 0, anonymous: false, provenance: true,
  subtitle-enabled: false, subtitle: "", subtitle-en: "",
  department: "", major: "", student-id: "", supervisor: "", class: "",
  date: "", date-cn: "", date-en: "", keywords-cn: (), keywords-en: (),
)

#let configure(info) = {
  assert(type(info) == dictionary, message: "ZUFE: info must be a dictionary")
  for key in ("degree", "report-style", "anonymous", "provenance") {
    if key in sys.inputs {
      let value = sys.inputs.at(key)
      if key in ("anonymous", "provenance") {
        assert(value in ("true", "false"), message: "ZUFE: " + key + " must be true or false")
        info.insert(key, value == "true")
      } else if key == "report-style" { info.insert(key, int(value)) }
      else { info.insert(key, value) }
    }
  }
  for key in info.keys() {
    assert(key in defaults, message: "ZUFE: unknown option: " + key)
  }
  let config = defaults + info
  for key in ("anonymous", "provenance", "subtitle-enabled") {
    assert(type(config.at(key)) == bool, message: "ZUFE: " + key + " must be true or false")
  }
  for key in ("keywords-cn", "keywords-en") {
    assert(type(config.at(key)) == array, message: "ZUFE: " + key + " must be an array")
    assert(config.at(key).all(x => type(x) == str), message: "ZUFE: keywords must be strings")
  }
  for key in defaults.keys().filter(k => type(defaults.at(k)) == str) {
    assert(type(config.at(key)) == str, message: "ZUFE: " + key + " must be text")
  }
  assert(config.title.trim() != "", message: "ZUFE: title is required")
  assert(config.degree in ("bachelor", "master", "doctor"), message: "ZUFE: degree must be bachelor, master, or doctor")
  assert(type(config.report-style) == int and config.report-style in (0, 1, 2), message: "ZUFE: report-style must be 0, 1, or 2")
  if config.date-cn == "" and config.date != "" {
    let parts = config.date.split("-")
    assert(parts.len() == 3, message: "ZUFE: date must be YYYY-MM-DD; use date-cn for literal wording")
    let date = datetime(year: int(parts.at(0)), month: int(parts.at(1)), day: int(parts.at(2)))
    config.date-cn = date.display("[year]年[month repr:numerical padding:none]月")
    if config.date-en == "" { config.date-en = date.display("[month repr:long] [year]") }
  }
  if config.abstract-title == "" { config.abstract-title = config.title }
  if config.anonymous { config.provenance = false }
  config + (
    school: if config.anonymous { "XX大学" } else { "浙江财经大学" },
    school-en: if config.anonymous { "XX UNIVERSITY" } else { "ZHEJIANG UNIVERSITY OF FINANCE AND ECONOMICS" },
    school-code: if config.anonymous { "XXXXX" } else { "11482" },
    degree-name: (bachelor: "本科", master: "硕士", doctor: "博士").at(config.degree),
    degree-en: if config.degree == "doctor" { "DOCTORAL THESIS" } else { "MASTER  THESIS" },
    include-statement: config.degree != "bachelor" or config.report-style == 0,
    include-acknowledgements: not config.anonymous and (config.degree != "bachelor" or config.report-style == 0),
    include-backcover: config.degree != "bachelor" and not config.anonymous,
  )
}
