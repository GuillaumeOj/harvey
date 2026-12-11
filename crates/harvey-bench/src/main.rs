//! Dataset seeder and performance harness.
//!
//! Allowed workspace dependencies: `harvey-core`.

fn main() {
    harvey_core::telemetry::install_panic_hook();
    harvey_core::telemetry::init("harvey-bench");
}

#[cfg(test)]
mod tests {
    #[test]
    fn skeleton_compiles() {}
}
