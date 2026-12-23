//! Who performs a mutation: the channel it came from and the user.

use serde::{Deserialize, Serialize};

use crate::{CoreError, SEEDED_USER_ID, UserId};

/// The channel a change came from. Matches the `change_log.source` CHECK.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Harvey.app (the main window).
    App,
    /// The MCP server (Claude Desktop).
    Mcp,
    /// The desktop widget.
    Widget,
}

impl Source {
    /// The stored text: `"app"`, `"mcp"` or `"widget"`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Mcp => "mcp",
            Self::Widget => "widget",
        }
    }
}

/// The author of a mutation, recorded in `change_log`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Actor {
    /// Where the change came from.
    pub source: Source,
    /// The user it is attributed to (the seeded user in v1).
    pub user_id: UserId,
}

impl Actor {
    /// The seeded user acting from the main app.
    #[must_use]
    pub const fn app() -> Self {
        Self::seeded(Source::App)
    }

    /// The seeded user acting through the MCP server.
    #[must_use]
    pub const fn mcp() -> Self {
        Self::seeded(Source::Mcp)
    }

    /// The seeded user acting from the widget.
    #[must_use]
    pub const fn widget() -> Self {
        Self::seeded(Source::Widget)
    }

    /// Refuses everyone but the main app.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource }`.
    pub(crate) fn require_app(self, resource: &'static str) -> Result<(), CoreError> {
        if self.source == Source::App {
            Ok(())
        } else {
            Err(CoreError::PermissionDenied { resource })
        }
    }

    const fn seeded(source: Source) -> Self {
        Self {
            source,
            user_id: SEEDED_USER_ID,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constructors_use_the_seeded_user() {
        for (actor, source, text) in [
            (Actor::app(), Source::App, "app"),
            (Actor::mcp(), Source::Mcp, "mcp"),
            (Actor::widget(), Source::Widget, "widget"),
        ] {
            assert_eq!(actor.source, source);
            assert_eq!(actor.user_id, SEEDED_USER_ID);
            assert_eq!(source.as_str(), text);
            assert_eq!(
                serde_json::to_string(&source).unwrap(),
                format!("\"{text}\"")
            );
            assert_eq!(
                serde_json::from_str::<Source>(&format!("\"{text}\"")).unwrap(),
                source
            );
        }
    }
}
