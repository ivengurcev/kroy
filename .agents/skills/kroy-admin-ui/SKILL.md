---
name: kroy-admin-ui
description: Create, modify, and review Kroy (Oysite) administration screens, settings forms, editor fields, dialogs, tables, and shared admin controls. Use for tasks affecting admin/ or the administrative UI, not public site widgets.
---

# Kroy administration UI

## Before implementation

- Read the repository's `AGENTS.md` and relevant current architecture rules and subsystem documentation. Inspect the nearest existing screen and the actual implementations of its shared controls.
- Apply the `css` skill for styling and `pseudographics` for interpreting or producing layout sketches when available. Do not copy their rules into this skill.
- Keep changes within the requested scope. Preserve JavaScript, React, CSS Modules, Vyaz SSR, and existing contracts.

## Reuse the UI library

Use existing shared components before writing markup or styles for another control. Check their actual props, behavior, and usage; names alone are not sufficient.

| Location | Responsibility |
| --- | --- |
| `admin/ui/NativeControls.jsx` | Input, Textarea, Select; native input wrappers |
| `admin/ui/FormField.jsx` | Field label, help, optional compact layout |
| `admin/ui/CompactForm.module.css` | Shared compact and long field layouts |
| `admin/ui/Switch.jsx` | Boolean on/off settings |
| `admin/ui/TokenControls.jsx` | TokenControl, ColorControl, DimensionControl, SelectControl, FontControl |
| `admin/ui/RichTextEditor.jsx` | Rich text editing |
| `admin/ui/ValidatedForm.jsx`, `FormError.jsx`, `formValidation.mjs` | Form validation and errors |
| `admin/ui/Button.jsx`, `Icon.jsx` | Actions and icons |
| `admin/ui/Modal.jsx`, `Tabs.jsx` | Dialogs and tabs |
| `admin/ui/Table.jsx`, `Tree.jsx` | Tables and hierarchical data |
| `admin/ui/StatusBadge.jsx`, `StatusIndicator.jsx` | Status presentation |
| `admin/ui/Card.jsx`, `AdminPanel.jsx` | Shared containers |
| `admin/editor/Field.jsx` | Schema-driven editor field dispatch |
| `admin/editor/` | ImageField, DocumentFileField, ListField, RelatedItemsField, MenuItemsField |
| `admin/components/` | Screen composition, AdminPageShell, AdminList, ActionFooter and domain forms |

- Prefer composition or a small backward-compatible extension of an existing component. Add a new reusable control only when existing controls cannot satisfy the actual requirement without an inappropriate change to their contract.
- Put genuinely reusable generic controls in `admin/ui/`; keep domain-specific composition in the appropriate component or editor directory. Do not create a shared abstraction for a one-off layout.
- Do not use raw native controls or custom buttons merely to bypass existing styles. Native elements remain appropriate inside shared control implementations or for unique behavior not covered by the library.
- Use `Switch` for boolean settings instead of a visible checkbox. Preserve existing `checkbox` schema compatibility: `Field.jsx` already maps both `checkbox` and `switch` to Switch. A native checkbox inside Switch is intentional. Do not replace multi-selection checkboxes with switches if they represent selection rather than on/off settings.
- Use Select for ordinary choices and SelectControl for supported rich/custom option rendering. For a small set of mutually exclusive choices, reuse an appropriate interactive control if available. The current SegmentedControl is disabled/display-only; do not assume it has an onChange API. Check the current implementation before extending it.
- Reuse the field dispatcher and existing schema metadata for editor controls. Do not create a parallel editor field registry or duplicate field schemas.

## Compact forms and layout

Prefer one horizontal row for each ordinary label and control when space permits. Align control starts across related rows. When labels are placed to the left of controls, right-align the label text within a consistent label column (`text-align: end` in left-to-right interfaces). When labels are above controls, including stacked mobile layouts, align them to the start (`text-align: start`). Reuse `FormField compact` or the existing compact field classes where appropriate.

```text
┌─────────────────────────────────────────────────────────┐
│       Название [ Главная страница           ]           │
│     Количество [ 12   ]                                 │
│          Режим [ Автоматически       ▾ ]                │
│                [●──] Включено                           │
│                                                         │
│ Описание                                                │
│ [                                                     ] │
│ [                                                     ] │
└─────────────────────────────────────────────────────────┘
```

- The sketch illustrates relative sizing and alignment, not visible borders or pixel dimensions. Keep the existing Switch label placement rather than reimplementing its layout.
- Size the field by its expected content, not by the width of the entire screen. Counts, short values, units, and small option sets need compact controls; ordinary text needs a sensible readable width. Long text, URLs where appropriate, rich text, lists, and complex editors may use more space.
- NativeControls use `width: 100%` intentionally. Constrain the field or control wrapper at the layout level, rather than changing the shared input width globally. Do not create arbitrary fixed widths that overflow narrow screens.
- Prefer a single uncluttered form column, grouping related settings. Use additional columns, tabs, or panels only when they improve the workflow or match the existing screen. Avoid decorative nested cards and redundant headings.
- Use visible labels; placeholders are examples or inherited values, not label replacements. Put help and validation messages near the relevant field. Keep inherited values distinct from explicit overrides when the existing data model supports inheritance.
- On small screens, stack labels and controls and allow action groups to wrap. New styles must be mobile-first. Keep long content, keyboard navigation, focus and touch interaction usable; no page-level horizontal overflow. Tables may scroll in their own container.

## Screen composition and actions

- Use `AdminPageShell` and existing workspace/header integration for comparable pages. Reuse AdminListToolbar, AdminListField, Pagination and useListPage for compatible list screens. Do not create an independent admin shell or duplicate existing header actions.
- Use ActionFooter for compatible editing screens, or the existing modal action area for dialogs. Respect its contract: it presents actions provided by the screen and filters unavailable actions.
- Use Button's existing variants and sizes; primary for the principal action, secondary for ordinary actions, compact/iconCompact/listIcon where appropriate. Use Icon rather than introducing a new icon library. Icon-only actions must have meaningful accessible names.
- Set submit buttons to `type="submit"` explicitly; Button defaults to `type="button"`. Reuse existing form IDs and footer submission patterns when actions are outside the form. Avoid nested forms.
- Reuse Modal for dialogs; preserve its busy and Escape behavior. Do not introduce a separate dialog system.

## Form behavior

- Prefer `ValidatedForm` and the existing validation helpers for submitted forms. Provide meaningful field names and native constraints so field-level errors can be associated with the correct controls. Use the existing structured API error mechanism (`formResponseError`, `kroy:field-errors`) and FormError for general failures as appropriate.
- Display actionable Russian UI labels, help and errors consistent with nearby screens. Do not show raw exceptions, SQL details, or unexplained HTTP errors to users.
- Preserve loading, empty, error, disabled, dirty and saving states as appropriate to the screen. Prevent duplicate submissions. Enable save only when changes can be saved. Keep unsaved input after a failed request and follow the existing cancel/reset behavior.
- For successful admin mutations that must update publication/dirty indicators, reuse `admin/editor/apiRequest.mjs` and the existing `kroy:saved` mechanism. Saving data and publishing a site are separate operations; do not publish automatically unless explicitly required.
- Reuse `useAutoSlug` when implementing the existing title-to-slug workflow; do not create another transliteration implementation.
- Keep SSR and hydration safe. Access browser-only APIs in effects or event handlers, not during server rendering.

## Styling

- Reuse administrative tokens from `admin/styles/AdminTheme.module.css`: semantic colors, spacing, radii, font sizes, control heights, and other shared values. Do not use public `--site-*` theme tokens for admin chrome or allow public theme changes to affect it.
- Keep theme tokens separate from component styles. Derive logically related values from base tokens. Use the shared control styles, CSS Modules, and expanded CSS formatting. Avoid local overrides of shared states or hard-coded duplicate design values.
- Preserve established control density, focus, disabled and invalid states. Do not redesign unrelated screens or global styles to solve a local layout problem.

## Verification

- Check actual component contracts and nearby examples, label associations, keyboard operation, validation, save/cancel and loading behavior as applicable.
- Review responsive behavior at 320, 375, 768, 1024 px and desktop. Follow current AGENTS.md restrictions: do not launch browsers, E2E, or create tests unless requested; use the prescribed diff check and relevant build when appropriate. Report what the user should verify manually.
- Do not commit or push without explicit instruction.
