import { WorkspaceNode } from '../types/notes';

const now = Date.now();
const hour = 3600 * 1000;

export const DEFAULT_WORKSPACE_NODES: WorkspaceNode[] = [
  {
    id: 'Welcome.md',
    name: 'Welcome.md',
    type: 'file',
    parentId: null,
    updatedAt: now - hour * 0.5,
    pinned: true,
    content: `# Welcome to Mica Notes

A clean, distraction-free Windows 11 Markdown studio built for organizing local notes and writing with instant live preview.

## Organizing Your Local Files

You can manage your entire folder hierarchy directly from the left Explorer pane:

- **Open a real local folder** using the **Open Local Folder** button in the top bar (Chrome & Edge desktop) to read and write \`.md\` files straight to disk.
- **Import existing notes or folders** from your machine at any time, or export your entire workspace as a clean folder \`.zip\` archive.
- **Drag and drop** any note onto a folder to reorganize it immediately.
- **Right-click** any file or folder to rename, move, duplicate, pin, or delete.

## Interactive Checklists

Click any checkbox right inside the Live Preview pane to toggle it in your Markdown source:

- [x] Organize notes into nested folders
- [x] Use formatting toolbar buttons or keyboard shortcuts (\`Ctrl+B\`, \`Ctrl+I\`, \`Ctrl+K\`)
- [ ] Connect a local Documents folder from your PC
- [ ] Try switching between **Editor**, **Split**, and **Preview** views

## Quick Reference Table

| Action | Shortcut | Toolbar Button |
| :--- | :--- | :--- |
| Bold selection | \`Ctrl + B\` | **B** |
| Italic selection | \`Ctrl + I\` | *I* |
| Insert link | \`Ctrl + K\` | Link icon |
| Save changes | \`Ctrl + S\` | Save button |
| Toggle sidebar | \`Ctrl + \\\\\` | Sidebar toggle |

> Tip: Drag the vertical divider between the Editor and Preview panes to adjust your preferred reading width, or double-click it to reset to 50/50.

## LaTeX Math Equations

Write inline math like $E = mc^2$ or $\\alpha + \\beta = \\gamma$ seamlessly inside sentences, or use centered math blocks:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$
`,
  },
  {
    id: 'Projects',
    name: 'Projects',
    type: 'folder',
    parentId: null,
    updatedAt: now - hour * 2,
  },
  {
    id: 'Projects/Q4 Release Plan.md',
    name: 'Q4 Release Plan.md',
    type: 'file',
    parentId: 'Projects',
    updatedAt: now - hour * 2,
    pinned: true,
    content: `# Q4 Release Plan

Key milestones and technical deliverables for the upcoming desktop release cycle.

## Release Milestones

1. Finalize Fluent 2 design tokens for light and dark Mica surfaces.
2. Complete local folder watcher and conflict-free save pipeline.
3. Run accessibility audit on keyboard navigation and focus states.
4. Package Windows installer and publish release notes.

## Deliverable Schedule

| Workstream | Owner | Target Date | Status |
| :--- | :--- | :--- | :--- |
| Core File Explorer | Elena Rostova | Dec 14 | In Review |
| Markdown Formatter | Marcus Chen | Dec 16 | Complete |
| Offline Zip Export | Priya Nair | Dec 18 | In Progress |
| QA & Keyboard Pass | David Kim | Dec 21 | Scheduled |

## Implementation Notes

\`\`\`ts
// Ensure safe filename normalization before writing to local disk
export function sanitizeFilename(input: string): string {
  return input.trim().replace(/[<>:"/\\\\|?*]/g, '-');
}
\`\`\`

## Pre-Ship Checklist

- [x] Verify Tab indentation inside code blocks and lists
- [x] Confirm dark mode contrast ratios meet WCAG AA
- [ ] Test importing nested 4-level directories from Windows Explorer
- [ ] Export full workspace archive and verify UTF-8 paths
`,
  },
  {
    id: 'Projects/Architecture Notes.md',
    name: 'Architecture Notes.md',
    type: 'file',
    parentId: 'Projects',
    updatedAt: now - hour * 14,
    content: `# Local Storage & Sync Architecture

Notes on keeping file edits snappy, predictable, and safe across both disk-backed folders and browser storage.

## Core Principles

- **Plain Text First**: Every note is stored as standard UTF-8 Markdown (\`.md\`) with zero proprietary lock-in.
- **Deterministic Paths**: Folder hierarchy mirrors real OS path segments (\`Folder/Subfolder/Note.md\`).
- **Instant Feedback**: Live preview updates on every keystroke while disk writes debounce cleanly and support manual \`Ctrl+S\`.

## Folder Structure Convention

\`\`\`text
Notes/
├── Welcome.md
├── Projects/
│   ├── Q4 Release Plan.md
│   └── Architecture Notes.md
├── Meeting Notes/
│   └── Weekly Design Sync.md
└── Journal/
    └── Daily Scratchpad.md
\`\`\`
`,
  },
  {
    id: 'Meeting Notes',
    name: 'Meeting Notes',
    type: 'folder',
    parentId: null,
    updatedAt: now - hour * 5,
  },
  {
    id: 'Meeting Notes/Weekly Design Sync.md',
    name: 'Weekly Design Sync.md',
    type: 'file',
    parentId: 'Meeting Notes',
    updatedAt: now - hour * 5,
    content: `# Weekly Design Sync

Date: December 11, 2026  
Attendees: Elena, Marcus, Priya, David

## Discussion Summary

- Reviewed the tabbed title bar layout modeled after Windows 11 Notepad.
- Agreed to keep metadata (word count, cursor line, file path) clean and unboxed without distracting badge clutter.
- Confirmed split-view resizing should snap smoothly and persist across sessions.

## Action Items

- [x] Add Heading 1–3 quick buttons and table generator to the formatting bar
- [x] Support interactive task checkboxes inside live preview
- [ ] Add outline drawer for jumping directly to headings in long documents
- [ ] Share updated keyboard shortcut guide with the team
`,
  },
  {
    id: 'Journal',
    name: 'Journal',
    type: 'folder',
    parentId: null,
    updatedAt: now - hour * 26,
  },
  {
    id: 'Journal/Daily Scratchpad.md',
    name: 'Daily Scratchpad.md',
    type: 'file',
    parentId: 'Journal',
    updatedAt: now - hour * 26,
    content: `# Daily Scratchpad

A quiet place for quick thoughts, reading excerpts, and rough drafts before filing them into project folders.

## Today's Focus

- [ ] Outline documentation for local folder organization
- [ ] Clean up archived notes from November
- [x] Test dark mode readability during late evening writing

## Reading Note

> Good writing tools get out of the way. When the file system is clear and formatting takes a single click, ideas move straight from thought to page.
`,
  },
];
