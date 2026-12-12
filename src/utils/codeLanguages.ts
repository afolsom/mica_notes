export interface CodeLanguageOption {
  id: string;
  label: string;
  aliases?: string[];
  samplePlaceholder?: string;
}

export const CODE_LANGUAGES: CodeLanguageOption[] = [
  { id: 'ts', label: 'TypeScript', aliases: ['typescript'], samplePlaceholder: '// TypeScript code' },
  { id: 'tsx', label: 'TSX (React)', aliases: ['typescriptreact'], samplePlaceholder: '// React TSX component' },
  { id: 'js', label: 'JavaScript', aliases: ['javascript'], samplePlaceholder: '// JavaScript code' },
  { id: 'jsx', label: 'JSX (React)', aliases: ['javascriptreact'], samplePlaceholder: '// React JSX component' },
  { id: 'python', label: 'Python', aliases: ['py'], samplePlaceholder: '# Python code' },
  { id: 'html', label: 'HTML', aliases: ['htm'], samplePlaceholder: '<!-- HTML markup -->' },
  { id: 'css', label: 'CSS', aliases: ['scss', 'less'], samplePlaceholder: '/* CSS rules */' },
  { id: 'json', label: 'JSON', aliases: ['jsonc'], samplePlaceholder: '{\n  "key": "value"\n}' },
  { id: 'sql', label: 'SQL', aliases: ['postgres', 'postgresql', 'mysql'], samplePlaceholder: 'SELECT * FROM notes;' },
  { id: 'bash', label: 'Bash / Shell', aliases: ['sh', 'zsh', 'shell', 'powershell', 'ps1'], samplePlaceholder: '# Shell command' },
  { id: 'csharp', label: 'C#', aliases: ['cs'], samplePlaceholder: '// C# code' },
  { id: 'cpp', label: 'C / C++', aliases: ['c', 'c++'], samplePlaceholder: '// C++ code' },
  { id: 'rust', label: 'Rust', aliases: ['rs'], samplePlaceholder: '// Rust code' },
  { id: 'go', label: 'Go', aliases: ['golang'], samplePlaceholder: '// Go code' },
  { id: 'java', label: 'Java', samplePlaceholder: '// Java code' },
  { id: 'yaml', label: 'YAML', aliases: ['yml'], samplePlaceholder: 'name: mica-notes' },
  { id: 'xml', label: 'XML', aliases: ['svg'], samplePlaceholder: '<note />' },
  { id: 'php', label: 'PHP', samplePlaceholder: '<?php\n// PHP code' },
  { id: 'markdown', label: 'Markdown', aliases: ['md'], samplePlaceholder: '# Nested Markdown' },
  { id: 'text', label: 'Plain Text', aliases: ['plaintext', 'txt', ''], samplePlaceholder: 'Plain text block' },
];

export function normalizeLanguageId(rawLang: string): string {
  const clean = rawLang.trim().toLowerCase();
  if (!clean) return 'text';
  const found = CODE_LANGUAGES.find(
    (l) => l.id === clean || l.aliases?.includes(clean)
  );
  return found ? found.id : clean;
}

export function getLanguageLabel(rawLang: string): string {
  const clean = rawLang.trim().toLowerCase();
  if (!clean) return 'Plain Text';
  const found = CODE_LANGUAGES.find(
    (l) => l.id === clean || l.aliases?.includes(clean)
  );
  return found ? found.label : rawLang.trim();
}
