from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'artifacts/tamar-ui-repair-20261101'
FILES = [
    'tamar-front/src/pages/SettingsPage/SettingsPage.jsx',
    'tamar-front/src/features/settings/styles/settingsFieldEditor.v4ao.css',
    'tamar-front/src/features/settings/styles/centralFieldEditor.css',
    'tamar-front/src/features/settings/components/CentralFieldEditor.jsx',
    'tamar-front/src/features/dashboard/components/UrgencyBreakdownCard.jsx',
    'tamar-front/src/pages/DashboardPage/dashboardResponsive.css',
    'tamar-front/src/features/dashboard/live/dashboardViewMode.css',
    'tamar-front/src/styles.css',
]
for name in FILES:
    target = EVIDENCE / 'before' / name
    if target.exists():
        raise SystemExit(f'Baseline already captured: {name}')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes((ROOT / name).read_bytes())
(EVIDENCE / 'source-files.json').write_text(json.dumps(FILES, indent=2), encoding='utf-8')

def edit(name, transform):
    file = ROOT / name
    raw = file.read_bytes()
    text = raw.decode('utf-8').replace('\r\n', '\n')
    updated = transform(text)
    assert updated != text, name
    file.write_bytes(updated.replace('\n', '\r\n' if b'\r\n' in raw else '\n').encode('utf-8'))

def settings(s):
    a = s.index('const ToggleSwitch =')
    b = s.index('\nconst SectionShell', a)
    s = s[:a] + '''const ToggleSwitch = ({ checked, onChange, label, description, disabled }) => (
    <label className={cn('tamar-settings-toggle', disabled && 'tamar-settings-toggle--disabled')}>
        <span className="tamar-settings-toggle__control">
            <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="sr-only" />
            <span className="tamar-ui-switch" aria-hidden="true" data-checked={checked}>
                <span className="tamar-ui-switch__knob" />
            </span>
        </span>
        <span className="tamar-settings-toggle__text"><span>{label}</span>{description && <small>{description}</small>}</span>
    </label>
);
''' + s[b:]
    s = s.replace('className="h-full max-h-[560px]"', 'className="tamar-settings-side-panel"')
    s = s.replace('space-y-1.5 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', 'tamar-settings-side-list space-y-1.5 p-1.5')
    s = s.replace('min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', 'tamar-settings-side-list space-y-1 p-1.5')
    s = s.replace('inquiry-page-surface flex h-full min-h-0 flex-col overflow-hidden p-3', 'tamar-settings-page inquiry-page-surface flex h-full min-h-0 flex-col p-3')
    s = s.replace("<main className={`min-h-0 flex-1 ${activeTab === 'fields' ? 'overflow-auto pt-1.5' : 'overflow-auto'}`}>", '<main className="tamar-settings-content" data-settings-tab={activeTab}>')
    s = s.replace('tamar-settings-fields-grid-v4ao mx-auto grid max-w-[1460px] gap-3 overflow-visible xl:grid-cols-[minmax(250px,0.82fr)_minmax(480px,1.85fr)_minmax(220px,0.68fr)]', 'tamar-settings-fields-grid-v4ao')
    s = s.replace('<div dir="rtl" className="min-h-0"><ActiveFieldsPanel', '<div dir="rtl" className="tamar-settings-active-region"><ActiveFieldsPanel')
    s = s.replace('<div dir="rtl" className="min-h-0"><CentralFieldEditor', '<div dir="rtl" className="tamar-settings-editor-region"><CentralFieldEditor')
    s = s.replace('<div dir="rtl" className="min-h-0"><TemplatePanel', '<div dir="rtl" className="tamar-settings-template-region"><TemplatePanel')
    return s
edit(FILES[0], settings)

def layout(s):
    start = s.index('@media (min-width: 1280px)')
    end = s.index('/* Compact SELECT', start)
    s = s[:start] + s[end:]
    start = s.index('/* Initial editor state only;')
    s = s[:start] + '''/* Size the workspace from its actual shell, including navigation and banners.
   Wide screens have independent panel scrollers; narrow/short screens use the
   page scroller so headers and actions never compete with nested viewports. */
.tamar-settings-page { min-width: 0; overflow: auto; }
.tamar-settings-content {
  min-width: 0; min-height: 0; flex: 1 0 auto;
  container-type: inline-size; overflow: visible;
}
.tamar-settings-fields-grid-v4ao {
  display: grid; width: 100%; min-width: 0; gap: 12px;
  grid-template-areas: "templates" "editor" "active";
  grid-template-columns: minmax(0, 1fr);
  padding-block: 6px 8px;
}
.tamar-settings-fields-grid-v4ao > div { min-width: 0; min-height: 0; }
.tamar-settings-active-region { grid-area: active; }
.tamar-settings-editor-region { grid-area: editor; }
.tamar-settings-template-region { grid-area: templates; }
.tamar-settings-side-list { min-width: 0; min-height: 0; }
.tamar-settings-editor-empty-v1,
.tamar-settings-editor-empty-v1 > div { width: 100%; min-height: 280px; }
.tamar-settings-editor-empty-v1 > div { border-style: dashed; }
.tamar-settings-page nav button:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
@media (min-height: 640px) {
  .tamar-settings-page { overflow: hidden; }
  .tamar-settings-content { flex: 1 1 0; overflow: auto; }
  @container (min-width: 960px) {
    .tamar-settings-fields-grid-v4ao {
      height: 100%; min-height: 320px;
      grid-template-areas: "active editor templates";
      grid-template-columns: clamp(230px, 23%, 380px) minmax(0, 1fr) clamp(210px, 20%, 340px);
      grid-template-rows: minmax(0, 1fr);
    }
    .tamar-settings-side-panel { height: 100%; }
    .tamar-settings-side-list { flex: 1 1 0; overflow: auto; overscroll-behavior: contain; }
    .tamar-settings-editor-empty-v1,
    .tamar-settings-editor-empty-v1 > div { height: 100%; min-height: 0; }
    .tamar-settings-editor-region > .tamar-central-field-editor { height: 100%; }
    .tamar-settings-editor-region > .tamar-central-field-editor .tfe-body { flex: 1 1 0; overflow: auto; }
  }
}
'''
    return s
edit(FILES[1], layout)
edit(FILES[2], lambda s: s.replace('height: auto; max-height: var(--tfe-available-height, none);', 'height: auto;').replace('flex: 0 1 auto; overflow: auto;', 'flex: 0 1 auto; overflow: visible;'))
def central(s):
    s = s.replace('useEffect, useLayoutEffect, useRef', 'useEffect, useRef')
    a = s.index('// A viewport limit,')
    b = s.index('function Section', a)
    s = s[:a] + s[b:]
    s = s.replace('    const frame = useRef(null);\n    useEditorViewport(frame, field?.id);\n', '')
    return s.replace('<article ref={frame}', '<article')
edit(FILES[3], central)

def donut(s):
    s = s.replace('<div className="tamar-claude-urgency-body">\n                    {renderLegend()}', '<div className="tamar-claude-urgency-body" data-distribution-empty={legend.length === 0}>\n                    {legend.length > 0 && renderLegend()}')
    s = s.replace('            <div className="tamar-claude-urgency-expanded">', '            {legend.length === 0 ? <div className="dashboard-distribution-empty-body"><UrgencyDonutChart data={[]} /></div> : <>\n            <div className="tamar-claude-urgency-expanded">')
    pos = s.rindex('        </DashboardCard>')
    s = s[:pos] + '            </>}\n' + s[pos:]
    return s
edit(FILES[4], donut)
edit(FILES[5], lambda s: s + '''
/* Empty distribution occupies the full content area, without legend, summary
   or drilldown tracks. The period chart deliberately retains its axes. */
.dashboard-page-v4b.dashboard-responsive .tamar-claude-card > .tamar-claude-urgency-body[data-distribution-empty="true"] {
  display: flex !important;
  align-items: stretch !important;
  justify-content: center !important;
  padding: 0 !important;
  container-type: normal;
}
.dashboard-pie-empty { flex: 1 1 0; width: 100%; min-width: 0; text-align: center; }
.dashboard-distribution-empty-body { display: flex; flex: 1 1 0; min-height: 120px; min-width: 0; }
.dashboard-page-v4b.dashboard-responsive:has(.dashboard-distribution-empty-body) > .dashboard-primary-expanded-v4j-header {
  display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; min-width: 0;
}
.dashboard-page-v4b.dashboard-responsive .dashboard-primary-expanded-v4f:has(.dashboard-distribution-empty-body) {
  display: flex !important; flex: 1 1 0 !important; min-height: 240px !important; overflow: auto !important;
}
.dashboard-page-v4b.dashboard-responsive .tamar-claude-dashboard-card--expanded:has(.dashboard-distribution-empty-body) {
  display: flex !important; flex-direction: column; flex: 1 1 0; min-height: 240px !important; height: 100% !important;
}
.dashboard-page-v4b.dashboard-responsive .tamar-claude-dashboard-card--expanded:has(.dashboard-distribution-empty-body) > .tamar-claude-card-header {
  flex: 0 0 auto !important; flex-wrap: wrap;
}
''')
edit(FILES[6], lambda s: s.replace('var(--color-surface-base, #fff)', 'var(--color-surface-muted)').replace('outline: 2px solid #8db7ff;', 'outline: 2px solid var(--color-focus);').replace('.tamar-dashboard-mode-switch button:focus-visible', '''.tamar-dashboard-mode-switch button:not(:disabled):hover { background: var(--color-primary-soft); border-color: var(--color-primary); }
.tamar-dashboard-mode-switch button:disabled { cursor: not-allowed; opacity: .5; }
.tamar-dashboard-mode-switch button:focus-visible'''))
def switches(s):
    a = s.index('.tamar-ui-switch {')
    b = s.index('/* Card / panel / shared header */', a)
    return s[:a] + '''.tamar-ui-switch {
  position: relative; display: inline-block; box-sizing: border-box;
  width: 36px; height: 20px; flex: 0 0 auto;
  border: 1px solid var(--color-text-muted); border-radius: var(--radius-pill);
  background: var(--color-surface-muted); cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}
.tamar-ui-switch:is([aria-checked="true"], [data-checked="true"]) {
  border-color: var(--color-primary); background: var(--color-primary);
}
.tamar-ui-switch__knob {
  position: absolute; top: 2px; inset-inline-start: 2px;
  width: 14px; height: 14px; border-radius: 50%;
  background: var(--color-text-secondary); box-shadow: var(--shadow-sm);
  transition: inset-inline-start 160ms cubic-bezier(.22, 1, .36, 1), background-color 160ms ease;
}
.tamar-ui-switch:is([aria-checked="true"], [data-checked="true"]) .tamar-ui-switch__knob {
  inset-inline-start: 18px; background: var(--color-surface);
}
button.tamar-ui-switch:not(:disabled):hover,
.tamar-settings-toggle:not(.tamar-settings-toggle--disabled):hover .tamar-ui-switch { border-color: var(--color-primary-hover); }
.tamar-ui-switch:focus-visible,
.tamar-settings-toggle input:focus-visible + .tamar-ui-switch { outline: 2px solid var(--color-focus); outline-offset: 3px; }
.tamar-ui-switch:disabled { cursor: not-allowed; opacity: .5; }
.tamar-settings-toggle {
  display: flex; align-items: flex-start; gap: 12px; padding: 8px;
  border: 1px solid var(--color-border); border-radius: 16px;
  background: var(--color-surface-muted); cursor: pointer;
}
.tamar-settings-toggle__control { position: relative; display: flex; flex: 0 0 auto; margin-top: 3px; }
.tamar-settings-toggle__text { min-width: 0; flex: 1; color: var(--color-text-primary); font-size: 13px; font-weight: 900; }
.tamar-settings-toggle__text > small { display: block; margin-top: 4px; font-size: 11px; font-weight: 600; line-height: 1.8; color: var(--color-text-muted); }
.tamar-settings-toggle--disabled { cursor: not-allowed; opacity: .5; }
.tamar-settings-toggle--disabled .tamar-ui-switch { cursor: not-allowed; }

''' + s[b:]
edit(FILES[7], switches)
