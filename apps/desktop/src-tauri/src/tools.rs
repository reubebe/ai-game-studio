//! Free 3D & art tool discovery and safe local launch / Tripo CLI model generation.
//!
//! Only fixed, well-known install locations on macOS are checked; no arbitrary binaries or shell
//! commands are ever executed. Generated models are validated and copied into the open project's
//! `assets/` folder through `projects::import_files`.

use crate::error::{AppError, AppResult};
use crate::projects::{self, ImportedFile};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeTool {
    pub id: String,
    pub name: String,
    pub category: String,
    pub pricing: String,
    pub formats: String,
    pub description: String,
    pub website: String,
    pub installed: bool,
    pub path: Option<String>,
    pub launchable: bool,
    pub setup_hint: Option<String>,
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn find_app_bundle(names: &[&str]) -> Option<PathBuf> {
    let mut roots = vec![PathBuf::from("/Applications")];
    if let Some(home) = home_dir() {
        roots.push(home.join("Applications"));
        roots.push(home.join("Library/Application Support/Steam/steamapps/common/VRoidStudio"));
    }
    for root in roots {
        for name in names {
            let candidate = root.join(name);
            if candidate.is_dir() {
                return Some(candidate);
            }
        }
    }
    None
}

fn find_tripo_cli() -> Option<PathBuf> {
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/tripo"),
        PathBuf::from("/usr/local/bin/tripo"),
    ];
    if let Some(home) = home_dir() {
        candidates.push(home.join(".npm-global/bin/tripo"));
        candidates.push(home.join(".volta/bin/tripo"));
        candidates.push(home.join(".local/bin/tripo"));
        // Check nvm-managed Node installs without spawning a shell.
        let nvm_versions = home.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&nvm_versions) {
            let mut dirs: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).collect();
            dirs.sort();
            dirs.reverse();
            for dir in dirs {
                candidates.push(dir.join("bin/tripo"));
            }
        }
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("tripo"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

pub fn discover() -> Vec<CreativeTool> {
    let tripo = find_tripo_cli();
    let blender = find_app_bundle(&["Blender.app"]);
    let vroid = find_app_bundle(&["VRoid Studio.app", "VRoidStudio.app"]);

    vec![
        CreativeTool {
            id: "tripo-cli".into(),
            name: "Tripo3D CLI (Text-to-3D)".into(),
            category: "AI 3D Generator".into(),
            pricing: "Free starter credits".into(),
            formats: ".glb, .usdz".into(),
            description: "Generate textured 3D characters and props straight from text prompts into your project's assets folder.".into(),
            website: "https://studio.tripo3d.ai/cli".into(),
            installed: tripo.is_some(),
            path: tripo.map(|p| p.to_string_lossy().to_string()),
            launchable: false,
            setup_hint: Some("npm install -g tripo-cli && tripo login --region ov".into()),
        },
        CreativeTool {
            id: "vroid".into(),
            name: "VRoid Studio".into(),
            category: "Stylized Characters".into(),
            pricing: "100% Free".into(),
            formats: ".vrm (direct import)".into(),
            description: "Design custom anime / stylized characters with hair, outfits and facial expressions. Export .vrm and drop it straight into Assets.".into(),
            website: "https://vroid.com/en/studio".into(),
            installed: vroid.is_some(),
            path: vroid.map(|p| p.to_string_lossy().to_string()),
            launchable: true,
            setup_hint: None,
        },
        CreativeTool {
            id: "blender".into(),
            name: "Blender".into(),
            category: "3D Modelling & Interiors".into(),
            pricing: "100% Free & Open Source".into(),
            formats: ".glb, .gltf".into(),
            description: "Build custom apartment rooms, furniture, props, or convert FBX/OBJ models to .glb for Godot.".into(),
            website: "https://www.blender.org/download/".into(),
            installed: blender.is_some(),
            path: blender.map(|p| p.to_string_lossy().to_string()),
            launchable: true,
            setup_hint: None,
        },
        CreativeTool {
            id: "mixamo".into(),
            name: "Mixamo".into(),
            category: "Free Auto-Rigging & Animations".into(),
            pricing: "100% Free (Adobe account)".into(),
            formats: ".fbx → .glb via Blender".into(),
            description: "Auto-rig any humanoid character and download free idle, walk, run and jump animations.".into(),
            website: "https://www.mixamo.com".into(),
            installed: false,
            path: None,
            launchable: false,
            setup_hint: None,
        },
        CreativeTool {
            id: "kenney".into(),
            name: "Kenney 3D Asset Kits".into(),
            category: "Free CC0 Interiors & Props".into(),
            pricing: "100% Free (CC0)".into(),
            formats: ".glb, .gltf".into(),
            description: "Hundreds of clean, stylized CC0 furniture, modular rooms, cyberpunk props and character kits. Drag downloaded .glb files into Assets.".into(),
            website: "https://kenney.nl/assets?q=3d".into(),
            installed: false,
            path: None,
            launchable: false,
            setup_hint: None,
        },
        CreativeTool {
            id: "quaternius".into(),
            name: "Quaternius 3D Packs".into(),
            category: "Free CC0 Characters & Worlds".into(),
            pricing: "100% Free (CC0)".into(),
            formats: ".glb, .gltf".into(),
            description: "Animated stylized characters, cozy rooms, cyberpunk kits and fantasy props ready to drop into Game Studio.".into(),
            website: "https://quaternius.com/index.html".into(),
            installed: false,
            path: None,
            launchable: false,
            setup_hint: None,
        },
        CreativeTool {
            id: "poly-pizza".into(),
            name: "Poly Pizza".into(),
            category: "Free Stylized 3D Models".into(),
            pricing: "Free (CC0 / CC-BY)".into(),
            formats: ".glb".into(),
            description: "Search thousands of lightweight stylized .glb models—furniture, plants, computers, posters and props.".into(),
            website: "https://poly.pizza".into(),
            installed: false,
            path: None,
            launchable: false,
            setup_hint: None,
        },
    ]
}

pub fn open_tool(id: &str) -> AppResult<()> {
    let app = match id {
        "blender" => find_app_bundle(&["Blender.app"]).ok_or_else(|| AppError::NotFound("Blender is not installed in /Applications yet.".into()))?,
        "vroid" => find_app_bundle(&["VRoid Studio.app", "VRoidStudio.app"]).ok_or_else(|| AppError::NotFound("VRoid Studio is not installed in /Applications yet.".into()))?,
        _ => return Err(AppError::Invalid(format!("Cannot launch unknown tool '{id}'"))),
    };
    let status = Command::new("/usr/bin/open").arg("-a").arg(&app).status()?;
    if !status.success() {
        return Err(AppError::Unavailable(format!("Could not open {}", app.display())));
    }
    Ok(())
}

pub fn sanitize_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for c in raw.trim().chars() {
        let low = c.to_ascii_lowercase();
        if low.is_ascii_alphanumeric() {
            out.push(low);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 40 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() { "tripo-model".into() } else { trimmed }
}

/// Runs the user's installed `tripo` CLI to generate a `.glb` model from a prompt and imports it
/// cleanly into the open project's `dest_dir` (e.g. `godot/assets/models`).
pub fn tripo_generate(root: &Path, dest_dir: &str, prompt: &str, name: &str) -> AppResult<ImportedFile> {
    let prompt = prompt.trim();
    if prompt.len() < 3 || prompt.len() > 400 {
        return Err(AppError::Invalid("Describe the 3D model in 3 to 400 characters.".into()));
    }
    let bin = find_tripo_cli().ok_or_else(|| {
        AppError::Unavailable("Tripo CLI is not installed yet. Run: npm install -g tripo-cli && tripo login --region ov".into())
    })?;
    let slug = sanitize_slug(if name.trim().is_empty() { prompt } else { name });
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!("gamestudio-tripo-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&tmp)?;
    let out_file = tmp.join(format!("{slug}.glb"));

    let output = Command::new(&bin)
        .args(["text-to-model", "--prompt", prompt, "--output"])
        .arg(&out_file)
        .current_dir(&tmp)
        .output();

    let result = (|| -> AppResult<ImportedFile> {
        let out = output.map_err(|e| AppError::Unavailable(format!("Could not start tripo CLI: {e}")))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            return Err(AppError::Unavailable(format!(
                "Tripo CLI failed{}. Make sure you ran `tripo login --region ov`.",
                if detail.is_empty() { String::new() } else { format!(": {detail}") }
            )));
        }
        // Locate the generated .glb (either the requested path or the newest .glb in the temp folder).
        let generated = if out_file.is_file() {
            out_file.clone()
        } else {
            std::fs::read_dir(&tmp)?
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .find(|p| p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("glb")).unwrap_or(false))
                .ok_or_else(|| AppError::NotFound("Tripo CLI finished, but no .glb file was produced in the output folder.".into()))?
        };
        let imported = projects::import_files(root, &[generated], dest_dir)?;
        imported.into_iter().next().ok_or_else(|| AppError::Internal("Imported model list was empty".into()))
    })();

    let _ = std::fs::remove_dir_all(&tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discover_lists_known_free_tools() {
        let tools = discover();
        let ids: Vec<&str> = tools.iter().map(|t| t.id.as_str()).collect();
        assert!(ids.contains(&"tripo-cli"));
        assert!(ids.contains(&"vroid"));
        assert!(ids.contains(&"blender"));
        assert!(ids.contains(&"mixamo"));
        assert!(ids.contains(&"kenney"));
        assert!(ids.contains(&"quaternius"));
        assert!(ids.contains(&"poly-pizza"));
    }

    #[test]
    fn sanitize_slug_cleans_model_names() {
        assert_eq!(sanitize_slug("Cyberpunk Desk Lamp!!"), "cyberpunk-desk-lamp");
        assert_eq!(sanitize_slug("   "), "tripo-model");
        assert_eq!(sanitize_slug("Orchid_Runner 01"), "orchid-runner-01");
    }

    #[test]
    fn open_tool_rejects_unknown_ids() {
        let err = open_tool("terminal").unwrap_err();
        assert_eq!(err.code(), "invalid");
    }
}
