// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `roshi routine next` and the like, for agents. Without such words it's the app.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = roshi_lib::command(&args) {
        std::process::exit(code);
    }
    roshi_lib::run()
}
