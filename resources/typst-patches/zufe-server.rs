//! Persistent, line-delimited desktop compiler. The caller owns the fixed
//! workspace and writes one revision before requesting the next compilation.
use std::io::{BufRead, Write};
use std::time::Instant;

use serde_json::{Value, json};
use typst::diag::{HintedStrResult, Warned};

use crate::args::{CompileCommand, Output};
use crate::compile::{CompileConfig, compile_and_export};
use crate::world::SystemWorld;

pub fn serve(command: &'static CompileCommand) -> HintedStrResult<()> {
    let mut config = CompileConfig::new(command)?;
    if matches!(config.output, Output::Stdout) {
        return Err("desktop server output must be a file path".into());
    }
    // Reuse the watch export cache without invoking watch status output.
    config.watching = true;
    let mut world = SystemWorld::new(Some(&command.args.input), &command.args.world, &command.args.process)
        .map_err(|e| e.to_string())?;
    let input = std::io::stdin();
    let mut output = std::io::stdout().lock();
    for line in input.lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        let request = serde_json::from_str::<Value>(&line);
        let reply = match request {
            Ok(request) if request.get("revision").and_then(Value::as_u64).is_some() => {
                let revision = request["revision"].as_u64().unwrap();
                let start = Instant::now();
                world.reset();
                let Warned { output: result, warnings } = compile_and_export(&mut world, &mut config);
                let mut diagnostics: Vec<String> = warnings.iter().map(|e| e.message.to_string()).collect();
                if let Err(errors) = &result {
                    diagnostics.extend(errors.iter().map(|e| e.message.to_string()));
                }
                let reply = json!({"revision": revision, "ok": result.is_ok(), "milliseconds": start.elapsed().as_secs_f64() * 1000.0, "diagnostics": diagnostics});
                comemo::evict(10);
                reply
            }
            _ => json!({"revision": null, "ok": false, "diagnostics": ["expected a JSON object with an unsigned revision"]}),
        };
        serde_json::to_writer(&mut output, &reply).map_err(|e| e.to_string())?;
        output.write_all(b"\n").map_err(|e| e.to_string())?;
        output.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}
