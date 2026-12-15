// Isolated search experiment. Accept UTF-8 documents only, never a path.
use regex::Regex;
use std::io::{BufRead, Write};
use std::{collections::HashMap, io, sync::LazyLock, time::Instant};
use unicode_normalization::UnicodeNormalization;

static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{M}+").unwrap());
static WORDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}_]+").unwrap());

fn term_counts(text: &str) -> (HashMap<String, usize>, usize) {
    let lower = text.to_lowercase();
    let folded = if lower.is_ascii() {
        lower
    } else {
        MARKS
            .replace_all(&lower.nfd().collect::<String>(), "")
            .into_owned()
    };
    let mut counts = HashMap::new();
    let mut length = 0;
    for word in WORDS.find_iter(&folded).map(|m| m.as_str()) {
        // JS String.length counts UTF-16 code units.
        if word.len() > 64 && word.encode_utf16().count() > 64 {
            continue;
        }
        if let Some(count) = counts.get_mut(word) {
            *count += 1;
        } else {
            counts.insert(word.to_owned(), 1);
        }
        length += 1;
    }
    (counts, length)
}

type Counts = (HashMap<String, usize>, usize);

fn batch(docs: &[String]) -> (Vec<Counts>, f64) {
    let start = Instant::now();
    let results = docs.iter().map(|s| term_counts(s)).collect();
    (results, start.elapsed().as_secs_f64() * 1000.0)
}

// One reply for every input line, in order. Only compiled regexes survive across requests.
fn serve(input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    writeln!(output, r#"{{"version":1}}"#)?;
    output.flush()?;
    for line in input.lines() {
        match serde_json::from_str::<Vec<String>>(&line?) {
            Ok(docs) => {
                serde_json::to_writer(&mut output, &batch(&docs))?;
                writeln!(output)?;
            }
            Err(_) => writeln!(output, r#"{{"error":"Expected an array of strings"}}"#)?,
        }
        output.flush()?;
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().nth(1).as_deref() == Some("--worker") {
        serve(io::stdin().lock(), io::BufWriter::new(io::stdout().lock()))?;
    } else {
        let input = io::read_to_string(io::stdin().lock())?;
        let docs: Vec<String> = serde_json::from_str(&input)?;
        serde_json::to_writer(io::stdout().lock(), &batch(&docs))?;
    }
    Ok(())
}

#[test]
fn ordered_replies_after_bad_input() {
    let mut output = Vec::new();
    serve(
        &b"[\"alpha alpha\"]\ninvalid\n[\"beta\"]\n[]\n"[..],
        &mut output,
    )
    .unwrap();
    let lines: Vec<serde_json::Value> = serde_json::Deserializer::from_slice(&output)
        .into_iter()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(lines.len(), 5);
    assert_eq!(lines[0]["version"], 1);
    assert_eq!(lines[1][0], serde_json::json!([[{"alpha": 2}, 2]]));
    assert!(lines[2]["error"].is_string());
    assert_eq!(lines[3][0], serde_json::json!([[{"beta": 1}, 1]]));
    assert_eq!(lines[4][0], serde_json::json!([]));
}

#[test]
fn shared_fixtures() {
    let fixtures: Vec<(String, (HashMap<String, usize>, usize))> =
        serde_json::from_str(include_str!("../fixtures.json")).unwrap();
    for (text, expected) in fixtures {
        assert_eq!(term_counts(&text), expected, "{text}");
    }
}
