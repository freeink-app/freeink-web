use base64::{Engine, engine::general_purpose::STANDARD};
use freeink_core::{Item, Page};
use freeink_render::{RenderResources, WetDrySurface};
use hayro::{hayro_syntax::Pdf, vello_cpu::color::palette::css::WHITE};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Renderer {
    resources: RenderResources,
    pdf: Option<Pdf>,
}

fn invalid() -> JsError {
    JsError::new("Unreadable page")
}

#[wasm_bindgen]
impl Renderer {
    pub fn create() -> Self {
        let mut resources = RenderResources::new();
        let db = resources.text.get_mut().font_system.db_mut();
        db.load_font_data(include_bytes!("../NotoSans-Regular.ttf").to_vec());
        db.set_sans_serif_family("Noto Sans");
        Self {
            resources,
            pdf: None,
        }
    }

    pub fn load(&mut self, bytes: Vec<u8>) -> Result<(), JsError> {
        self.pdf = None;
        self.pdf = Some(Pdf::new(Arc::new(bytes)).map_err(|_| invalid())?);
        Ok(())
    }

    pub fn page(&mut self, json: &str, width: u32) -> Result<Vec<u8>, JsError> {
        let page: Page = serde_json::from_str(json).map_err(|_| invalid())?;
        if !(1.0..=8000.).contains(&page.height()) || !(1..=3264).contains(&width) {
            return Err(invalid());
        }
        let scale = width as f32 / 816.;
        if scale < 0.1 || (page.height() as f32 * scale).ceil() * width as f32 > 4_100_000. {
            return Err(invalid());
        }
        if page.items.len() > 20_000 || page.pdf.as_ref().is_some_and(|pdf| pdf.parts.len() > 4096)
        {
            return Err(invalid());
        }
        let mut pixels = 32_000_000u32;
        let mut samples = 250_000usize;
        self.resources.images.clear();
        for item in &page.items {
            for mask in item.erasures() {
                samples = samples.checked_sub(mask.points.len()).ok_or_else(invalid)?;
            }
            match &**item {
                Item::Stroke {
                    ink_version,
                    points,
                    width,
                    ..
                } if *ink_version != 2 || points.is_empty() || !(0.1..=100.).contains(width) => {
                    return Err(invalid());
                }
                Item::Stroke { points, .. } => {
                    samples = samples.checked_sub(points.len()).ok_or_else(invalid)?
                }
                Item::Text { text, .. } if text.len() > 256 * 1024 => return Err(invalid()),
                Item::Image { src, .. } => {
                    let (mime, data) = src.split_once(";base64,").ok_or_else(invalid)?;
                    if !matches!(
                        mime,
                        "data:image/png" | "data:image/jpeg" | "data:image/webp" | "data:image/gif"
                    ) {
                        return Err(invalid());
                    }
                    let bytes = STANDARD.decode(data).map_err(|_| invalid())?;
                    let img = image::ImageReader::new(std::io::Cursor::new(&bytes))
                        .with_guessed_format()
                        .map_err(|_| invalid())?;
                    let (w, h) = img.into_dimensions().map_err(|_| invalid())?;
                    pixels = pixels
                        .checked_sub(w.saturating_mul(h))
                        .ok_or_else(invalid)?;
                    if w.saturating_mul(h) > 16_000_000 || image::load_from_memory(&bytes).is_err()
                    {
                        return Err(invalid());
                    }
                }
                _ => (),
            }
        }
        let mut s = WetDrySurface::new(scale);
        s.resize(scale, (816., page.height()));
        if let Some(pdf) = &page.pdf {
            let p = self
                .pdf
                .as_ref()
                .and_then(|d| d.pages().get(pdf.page as usize))
                .ok_or_else(invalid)?;
            let (pw, ph) = p.render_dimensions();
            let h = s.dry.height();
            if !(pw > 0. && ph > 0.) {
                return Err(invalid());
            }
            let settings = hayro::PixmapSettings {
                x_scale: (width as f32 + 0.01) / pw,
                y_scale: (h as f32 + 0.01) / ph,
                bg_color: WHITE,
            };
            let pix = hayro::render(
                p,
                &Default::default(),
                &Default::default(),
                &Default::default(),
                &settings,
            );
            if u32::from(pix.width()) != width || u32::from(pix.height()) != h {
                return Err(invalid());
            }
            let bytes: Vec<_> = pix
                .data()
                .iter()
                .flat_map(|p| [p.r, p.g, p.b, p.a])
                .collect();
            let out = s.dry.data_mut();
            if pdf.parts.is_empty() {
                out.copy_from_slice(&bytes)
            } else {
                out.fill(255);
                let dot = |n: f64| (n * width as f64 / 816.).round() as usize;
                let stride = width as usize * 4;
                for part in &pdf.parts {
                    let left = dot(part.left);
                    let right = dot(part.right);
                    let at = dot(part.at);
                    let to = dot(part.to);
                    if left > right
                        || right > width as usize
                        || at > to
                        || to > h as usize
                        || dot(part.top) > h as usize
                    {
                        return Err(invalid());
                    }
                    for y in at..to {
                        let row = (dot(part.top) + if part.stretched() { 0 } else { y - at })
                            .min(h as usize - 1);
                        let range = |r: usize| r * stride + 4 * left..r * stride + 4 * right;
                        out[range(y)].copy_from_slice(&bytes[range(row)]);
                    }
                }
            }
            s.draw_over(&page.items, &mut self.resources);
        } else {
            s.rebuild_dry(&page, &mut self.resources, false);
        }
        Ok(s.dry.take())
    }
}

use freeink_core::PageTemplate;
use freeink_ink::{InkTool, StrokeStyle};
use freeink_input::{InputSource, LiveStrokeBuffer, PointerEvent, PointerPhase};
use freeink_render::DirtyRect;
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = globalThis)]
    fn paint(x: u32, y: u32, width: u32, height: u32, pixels: &[u8]);
}

#[wasm_bindgen]
pub struct Paper {
    surface: WetDrySurface,
    template: PageTemplate,
    stroke: LiveStrokeBuffer,
    height: f64,
    tool: InkTool,
}

impl Paper {
    fn show(&self, area: DirtyRect) {
        let data = self.surface.composite_rgba_patch(area, |rgba| rgba);
        paint(area.x, area.y, area.w, area.h, data.as_flattened());
    }
}

#[wasm_bindgen]
impl Paper {
    #[wasm_bindgen(constructor)]
    pub fn new(
        template: &str,
        height: f64,
        width: u32,
        pixels: &[u8],
        highlight: bool,
    ) -> Result<Paper, JsError> {
        let template = serde_json::from_str(template).map_err(|_| invalid())?;
        let scale = width as f32 / 816.;
        let mut surface = WetDrySurface::new(scale);
        surface.resize(scale, (816., height));
        surface.show_pixels(width, pixels);
        let tool = if highlight {
            InkTool::Highlighter
        } else {
            InkTool::Pen
        };
        Ok(Paper {
            surface,
            template,
            height,
            tool,
            stroke: LiveStrokeBuffer::start(tool, true, false),
        })
    }
    pub fn sample(&mut self, pen: bool, up: bool, values: &[f64]) {
        let &[x, y, pressure, tilt_x, tilt_y, twist, time_ms] = values else {
            return;
        };
        self.stroke.push(&PointerEvent {
            pointer_id: 0,
            source: if pen {
                InputSource::Pen
            } else {
                InputSource::Mouse
            },
            phase: if up {
                PointerPhase::Up
            } else {
                PointerPhase::Move
            },
            x: x.clamp(0., 816.),
            y: y.clamp(0., self.height),
            pressure,
            tilt_x,
            tilt_y,
            twist,
            time_ms,
            eraser_tip: false,
            right_button: false,
        });
    }

    pub fn draw(&mut self, finish: bool) -> Option<String> {
        let high = self.tool == InkTool::Highlighter;
        let color = if high { "#ffdc38" } else { "#1556ba" };
        let mut result = None;
        let style = StrokeStyle {
            tool: self.tool,
            width: if high { 20. } else { 4. },
            ..Default::default()
        };
        let dirty = if finish {
            let points = std::mem::replace(
                &mut self.stroke,
                LiveStrokeBuffer::start(self.tool, true, false),
            )
            .finalize();
            let item = Item::Stroke {
                id: None,
                ink_version: 2,
                tool: style.tool,
                color: color.into(),
                width: style.width,
                smoothing: Some(style.smoothing),
                points,
                cut: style.cut,
                dashed: false,
                erasures: vec![],
            };
            result = serde_json::to_string(&item).ok();
            self.surface.commit_stroke(&Arc::new(item), self.template)
        } else {
            self.surface
                .paint_wet(&self.stroke.wet_points(), style, color, self.template)
        };
        if let Some(area) = dirty {
            self.show(area);
        }
        result
    }
}
