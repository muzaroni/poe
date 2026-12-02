#![allow(dead_code)]
mod catalog;
mod models;
mod scoring;

use models::{Mercenary, Skill, SupportTier};
use serde::Deserialize;

#[derive(Deserialize)]
struct Warrant {
    build: String,
    level: Option<u32>,
    skills: Vec<ImportedSkill>,
}

#[derive(Deserialize)]
struct ImportedSkill {
    name: String,
    supports: Vec<ImportedSupport>,
}

#[derive(Deserialize)]
struct ImportedSupport {
    name: String,
    tier: u8,
}

fn score(warrant: Warrant) -> models::ScoreResult {
    let (class_name, family, infamous) = catalog::classify_class(&warrant.build);
    let skills = warrant
        .skills
        .into_iter()
        .map(|skill| {
            let (canonical, _) = catalog::canonical_skill(&skill.name);
            let supports = skill
                .supports
                .into_iter()
                .map(|support| {
                    let (canonical, _) = catalog::canonical_support(&support.name);
                    (canonical, SupportTier::from_u8(support.tier))
                })
                .collect();
            let mut entry = Skill::new(skill.name, canonical).with_supports(supports);
            entry.level = warrant.level.and_then(models::infer_mercenary_skill_level);
            entry.level_estimated = entry.level.is_some();
            entry
        })
        .collect();
    scoring::score_mercenary(
        &Mercenary {
            class_name,
            family,
            infamous,
            level: warrant.level,
            skills,
            ..Default::default()
        },
        false,
    )
}

thread_local! {
    static BUFFER: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn prepare(length: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buffer| {
        buffer.resize(length, 0);
        buffer.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn score_json() -> u64 {
    BUFFER.with_borrow_mut(|buffer| {
        let Ok(warrant) = serde_json::from_slice(buffer) else {
            return 0;
        };
        buffer.clear();
        if serde_json::to_writer(&mut *buffer, &score(warrant)).is_err() {
            return 0;
        }
        ((buffer.len() as u64) << 32) | buffer.as_ptr() as u64
    })
}
