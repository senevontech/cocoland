//! The Rust generator must reproduce the web game's Poolrooms exactly.
//! `poolrooms_web.json` is exported from shared/maps.ts (see README).

use poolrooms::course::{create_poolrooms, Axis, SlabType, Style};

#[test]
fn matches_web_layout() {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/poolrooms_web.json")).unwrap();
    let web: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let ours = create_poolrooms();

    assert_eq!(web["courseLength"].as_f64().unwrap(), ours.course_length);
    assert_eq!(web["monsterCount"].as_u64().unwrap() as u32, ours.monster_count);

    let web_slabs = web["slabs"].as_array().unwrap();
    assert_eq!(web_slabs.len(), ours.slabs.len());

    for (w, o) in web_slabs.iter().zip(&ours.slabs) {
        assert_eq!(w["id"].as_str().unwrap(), o.id);
        let close = |key: &str, v: f64| {
            let wv = w[key].as_f64().unwrap_or(0.0);
            assert!((wv - v).abs() < 1e-9, "{} {key}: web {wv} vs rust {v}", o.id);
        };
        close("x", o.x);
        close("y", o.y);
        close("z", o.z);
        close("width", o.width);
        close("depth", o.depth);
        close("height", o.height);

        let kind = match o.kind {
            SlabType::Solid => "solid",
            SlabType::Moving => "moving",
            SlabType::Sinking => "sinking",
            SlabType::Checkpoint => "checkpoint",
        };
        assert_eq!(w["type"].as_str().unwrap(), kind, "{}", o.id);

        let style = match o.style {
            Style::Tile => "tile",
            Style::Float => "float",
            Style::Tide => "tide",
        };
        assert_eq!(w["style"].as_str().unwrap(), style, "{}", o.id);

        if let Some(axis) = o.axis {
            let a = match axis {
                Axis::X => "x",
                Axis::Y => "y",
                Axis::Z => "z",
            };
            assert_eq!(w["moveAxis"].as_str().unwrap(), a);
            close("moveRange", o.move_range);
            close("moveSpeed", o.move_speed);
            close("movePhase", o.move_phase);
        }
    }
}
