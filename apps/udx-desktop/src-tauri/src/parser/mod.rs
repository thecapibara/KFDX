pub mod anitube;
pub mod dedup;
pub mod deobfuscator;
pub mod eneyida;
pub mod fuzzy;
pub mod models;
pub mod playerjs;
pub mod uafix;
pub mod uaserials;

pub use crate::parser::models::*;

/// Extracts readable text from an HTML element while skipping embedded `<script>`, `<style>`, `<noscript>`, `<template>`, and `<iframe>` elements.
pub fn clean_element_text(el: scraper::ElementRef<'_>) -> String {
    fn walk_element(el: scraper::ElementRef<'_>, out: &mut String) {
        for child in el.children() {
            if let Some(text) = child.value().as_text() {
                out.push_str(text);
            } else if let Some(child_el) = scraper::ElementRef::wrap(child) {
                let tag = child_el.value().name();
                if tag.eq_ignore_ascii_case("script")
                    || tag.eq_ignore_ascii_case("style")
                    || tag.eq_ignore_ascii_case("noscript")
                    || tag.eq_ignore_ascii_case("template")
                    || tag.eq_ignore_ascii_case("iframe")
                {
                    continue;
                }
                let is_block = tag.eq_ignore_ascii_case("p")
                    || tag.eq_ignore_ascii_case("br")
                    || tag.eq_ignore_ascii_case("div")
                    || tag.eq_ignore_ascii_case("li");
                if is_block {
                    out.push(' ');
                }
                walk_element(child_el, out);
                if is_block {
                    out.push(' ');
                }
            }
        }
    }

    let mut raw = String::new();
    walk_element(el, &mut raw);
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use scraper::{Html, Selector};

    #[test]
    fn test_clean_element_text_strips_embedded_scripts_and_styles() {
        let html = r#"
        <div itemprop="description">
            У центрі історії аквалангіст.<br>
            <script>(function(){var e=document.createElement("canvas");return e.toDataURL()})()</script>
            <style>.ad-box { display: none; }</style>
            <p>Другий абзац сюжету.</p>
        </div>
        "#;
        let doc = Html::parse_fragment(html);
        let sel = Selector::parse(r#"[itemprop="description"]"#).unwrap();
        let el = doc.select(&sel).next().unwrap();
        let cleaned = super::clean_element_text(el);
        assert_eq!(
            cleaned,
            "У центрі історії аквалангіст. Другий абзац сюжету."
        );
        assert!(!cleaned.contains("canvas"));
        assert!(!cleaned.contains("display"));
    }
}
