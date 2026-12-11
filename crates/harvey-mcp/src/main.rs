//! MCP server (stdio).
//!
//! stdout is the MCP protocol channel: `main` must never write anything else to it.
//!
//! Allowed workspace dependencies: `harvey-core`.

fn main() {
    harvey_core::telemetry::install_panic_hook();
    harvey_core::telemetry::init("harvey-mcp");
}

#[cfg(test)]
mod tests {
    #[test]
    fn skeleton_compiles() {}
}
