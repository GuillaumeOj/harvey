// SPIKE(#26): replaced by #87.

//! Memory harness: prints this process's own `phys_footprint` at each step of the spike API.
//!
//! Variant A: `cargo run -p harvey-ffi --release --example spike_mem`
//! Variant B: `cargo run -p harvey-ffi --release --example spike_mem --no-default-features --features spike-sync`
//!
//! macOS only (the footprint comes from `proc_pid_rusage`); elsewhere it prints a notice.

#[cfg(target_os = "macos")]
fn main() {
    use harvey_ffi::{spike_counter_get, spike_counter_increment, spike_open, spike_runtime_info};

    fn footprint() -> u64 {
        spike_runtime_info().phys_footprint_bytes
    }

    let info = spike_runtime_info();
    let dir = tempfile::tempdir().expect("temp dir");
    let mut rows: Vec<(&str, u64)> = vec![("start", info.phys_footprint_bytes)];

    spike_open(dir.path().to_str().expect("utf-8 temp path").to_owned()).expect("spike_open");
    rows.push(("after spike_open", footprint()));
    spike_counter_increment().expect("increment");
    rows.push(("after 1 increment", footprint()));
    for _ in 1..100 {
        spike_counter_increment().expect("increment");
    }
    rows.push(("after 100 increments", footprint()));
    let value = spike_counter_get().expect("get");
    rows.push(("after get", footprint()));
    assert_eq!(value, 100);

    let start = rows[0].1;
    println!("variant: {} (uniffi {})", info.variant, info.uniffi_version);
    println!("| step | phys_footprint (KiB) | delta vs start (KiB) |");
    println!("|---|---:|---:|");
    for (step, bytes) in rows {
        let delta = i128::from(bytes) - i128::from(start);
        println!("| {step} | {} | {:+} |", bytes / 1024, delta / 1024);
    }
}

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("spike_mem measures phys_footprint, which is macOS only");
}
