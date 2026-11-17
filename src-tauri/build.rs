fn main() {
    println!(
        "cargo:rustc-env=ZUFE_BUILD_TARGET={}",
        std::env::var("TARGET").unwrap()
    );
    tauri_build::build();
}
