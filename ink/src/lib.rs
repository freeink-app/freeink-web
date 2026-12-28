//! Only drawing and samples. All coordinates are in desktop page units.
use freeink_core::{Item, Page, PageTemplate};
use freeink_ink::{InkTool, StrokeStyle};
use freeink_input::{InputSource, LiveStrokeBuffer, PointerEvent, PointerPhase};
use freeink_render::{DirtyRect, WetDrySurface, draw_item, draw_paper_template};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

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
}

fn stroke() -> LiveStrokeBuffer {
    LiveStrokeBuffer::start(InkTool::Pen, true, false)
}

const COLOR: &str = "#1556ba";
const WIDTH: f64 = 5.0;

impl Paper {
    fn show(&self, area: DirtyRect) {
        let data = self.surface.composite_rgba_patch(area, |rgba| rgba);
        paint(area.x, area.y, area.w, area.h, data.as_flattened());
    }
}

#[wasm_bindgen]
impl Paper {
    #[wasm_bindgen(constructor)]
    pub fn new(json: &str) -> Result<Paper, JsError> {
        // shortcut: one known portrait ink page, replace with a partial view in stage 1.
        let page: Page =
            serde_json::from_str(json).map_err(|_| JsError::new("Unsupported page"))?;
        if page.pdf.is_some()
            || page.landscape
            || page
                .items
                .iter()
                .any(|i| !matches!(**i, Item::Stroke { ink_version: 2, .. }))
        {
            return Err(JsError::new("Unsupported page"));
        }
        let mut surface = WetDrySurface::new(1.0);
        draw_paper_template(&mut surface.dry, page.template, 1.0);
        for item in page.items {
            draw_item(&mut surface.dry, &item, page.template, 1.0);
        }
        let paper = Self {
            surface,
            template: page.template,
            stroke: stroke(),
        };
        paper.show(paper.surface.full_rect());
        Ok(paper)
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
            y: y.clamp(0., 1056.),
            pressure,
            tilt_x,
            tilt_y,
            twist,
            time_ms,
            eraser_tip: false,
            right_button: false,
        });
    }

    pub fn draw(&mut self, finish: bool) {
        let style = StrokeStyle {
            width: WIDTH,
            ..Default::default()
        };
        let dirty = if finish {
            let points = std::mem::replace(&mut self.stroke, stroke()).finalize();
            let item = Item::Stroke {
                id: None,
                ink_version: 2,
                tool: style.tool,
                color: COLOR.into(),
                width: WIDTH,
                smoothing: Some(style.smoothing),
                points,
                cut: style.cut,
                dashed: false,
                erasures: vec![],
            };
            self.surface.commit_stroke(&Arc::new(item), self.template)
        } else {
            self.surface
                .paint_wet(&self.stroke.wet_points(), style, COLOR, self.template)
        };
        if let Some(area) = dirty {
            self.show(area);
        }
    }
}
