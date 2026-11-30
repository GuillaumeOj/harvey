//! Redaction of titles and identifiers in spike output and reports.
//!
//! Default: every title becomes `<title-N>` and every identifier `<id-N>`,
//! stable within one run so relations stay readable ("same id before and
//! after the move"). `--show-titles` reveals titles on the terminal only;
//! reports are always fully redacted.

use std::collections::HashMap;

#[derive(Debug, Default)]
pub struct Redactor {
    show_titles: bool,
    ids: HashMap<String, usize>,
    titles: HashMap<String, usize>,
}

impl Redactor {
    pub fn new(show_titles: bool) -> Self {
        Self {
            show_titles,
            ..Self::default()
        }
    }

    /// Terminal form of a title: real when `--show-titles`, else redacted.
    pub fn title(&mut self, title: &str) -> String {
        if self.show_titles {
            title.to_owned()
        } else {
            self.title_redacted(title)
        }
    }

    /// Report form of a title: always redacted. Spike-owned titles
    /// (`Harvey Spike…`) are kept since they are fixed strings, not data.
    pub fn title_redacted(&mut self, title: &str) -> String {
        if title.starts_with("Harvey Spike") {
            return title.to_owned();
        }
        let next = self.titles.len() + 1;
        let n = *self.titles.entry(title.to_owned()).or_insert(next);
        format!("<title-{n}>")
    }

    /// Identifiers are always redacted, on the terminal too.
    pub fn id(&mut self, id: &str) -> String {
        let next = self.ids.len() + 1;
        let n = *self.ids.entry(id.to_owned()).or_insert(next);
        format!("<id-{n}>")
    }

    pub fn opt_id(&mut self, id: Option<&str>) -> String {
        id.map_or_else(|| "nil".to_owned(), |id| self.id(id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_stable_and_distinct() {
        let mut r = Redactor::new(true);
        assert_eq!(r.id("AAA"), "<id-1>");
        assert_eq!(r.id("BBB"), "<id-2>");
        assert_eq!(r.id("AAA"), "<id-1>");
        assert_eq!(r.opt_id(None), "nil");
        assert_eq!(r.opt_id(Some("BBB")), "<id-2>");
    }

    #[test]
    fn titles_are_redacted_unless_shown() {
        let mut hidden = Redactor::new(false);
        assert_eq!(hidden.title("Work"), "<title-1>");
        assert_eq!(hidden.title("Home"), "<title-2>");
        assert_eq!(hidden.title("Work"), "<title-1>");

        let mut shown = Redactor::new(true);
        assert_eq!(shown.title("Work"), "Work");
        assert_eq!(shown.title_redacted("Work"), "<title-1>");
    }

    #[test]
    fn spike_titles_are_kept() {
        let mut r = Redactor::new(false);
        assert_eq!(r.title("Harvey Spike A"), "Harvey Spike A");
        assert_eq!(r.title_redacted("Harvey Spike"), "Harvey Spike");
    }
}
