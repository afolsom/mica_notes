import React, { useMemo, useState } from 'react';
import { Folder, FolderRoot, Trash2, X } from 'lucide-react';
import { WorkspaceNode } from '../types/notes';

interface MoveDialogProps {
  node: WorkspaceNode;
  allNodes: WorkspaceNode[];
  rootLabel: string;
  onConfirm: (targetFolderId: string | null) => void;
  onCancel: () => void;
}

export const MoveNodeDialog: React.FC<MoveDialogProps> = ({
  node,
  allNodes,
  rootLabel,
  onConfirm,
  onCancel,
}) => {
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(node.parentId);

  const availableFolders = useMemo(() => {
    return allNodes
      .filter((n) => {
        if (n.type !== 'folder') return false;
        if (n.id === node.id) return false;
        if (node.type === 'folder' && n.id.startsWith(`${node.id}/`)) return false;
        return true;
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [allNodes, node]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.07] dark:border-white/[0.07]">
          <h2
            id="move-dialog-title"
            className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
          >
            Move "{node.name}"
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1 rounded-md text-[#6B6B6B] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 max-h-72 overflow-y-auto space-y-1">
          <button
            type="button"
            onClick={() => setSelectedFolderId(null)}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-[13px] text-left transition-colors ${
              selectedFolderId === null
                ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] font-medium'
                : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.06]'
            }`}
          >
            <FolderRoot className="w-4 h-4 shrink-0" />
            <span>{rootLabel} (Root)</span>
          </button>

          {availableFolders.map((folder) => {
            const depth = folder.id.split('/').length - 1;
            const selected = selectedFolderId === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => setSelectedFolderId(folder.id)}
                style={{ paddingLeft: `${depth * 16 + 12}px` }}
                className={`w-full flex items-center gap-2.5 pr-3 py-2 rounded-md text-[13px] text-left transition-colors ${
                  selected
                    ? 'bg-[#0067C0]/12 dark:bg-[#60CDFF]/15 text-[#0067C0] dark:text-[#60CDFF] font-medium'
                    : 'text-[#333333] dark:text-[#D4D4D4] hover:bg-black/[0.045] dark:hover:bg-white/[0.06]'
                }`}
              >
                <Folder className="w-4 h-4 text-[#D99B26] dark:text-[#F4C152] shrink-0" />
                <span className="truncate">{folder.id}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-4 rounded-md text-[13px] font-medium text-[#333333] dark:text-[#E2E2E2] bg-white dark:bg-[#333336] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(selectedFolderId)}
            className="h-8 px-4 rounded-md text-[13px] font-medium bg-[#0067C0] hover:bg-[#005A9E] dark:bg-[#60CDFF] dark:hover:bg-[#7AD5FF] text-white dark:text-[#141414]"
          >
            Move Here
          </button>
        </div>
      </div>
    </div>
  );
};

interface DeleteDialogProps {
  node: WorkspaceNode;
  descendantCount: number;
  isDiskBacked: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteConfirmDialog: React.FC<DeleteDialogProps> = ({
  node,
  descendantCount,
  isDiskBacked,
  onConfirm,
  onCancel,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-xl bg-white dark:bg-[#2C2C2E] border border-black/[0.1] dark:border-white/[0.1] shadow-2xl overflow-hidden"
      >
        <div className="p-5 space-y-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#C42B1C]/10 dark:bg-[#FF99A4]/15 flex items-center justify-center text-[#C42B1C] dark:text-[#FF99A4] shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <h2
              id="delete-dialog-title"
              className="text-[15px] font-semibold text-[#1A1A1A] dark:text-[#F3F3F3]"
            >
              Delete {node.type === 'folder' ? 'folder' : 'note'}?
            </h2>
          </div>

          <p className="text-[13px] leading-relaxed text-[#5C5C5C] dark:text-[#B4B4B4]">
            Are you sure you want to delete <span className="font-medium text-[#1A1A1A] dark:text-white">{node.name}</span>
            {node.type === 'folder' && descendantCount > 0
              ? ` and its ${descendantCount} nested ${descendantCount === 1 ? 'item' : 'items'}`
              : ''}
            ?
            {isDiskBacked
              ? ' This will permanently remove it from your local folder on disk.'
              : ' This action cannot be undone.'}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-[#F9F9FB] dark:bg-[#232325] border-t border-black/[0.07] dark:border-white/[0.07]">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 px-4 rounded-md text-[13px] font-medium text-[#333333] dark:text-[#E2E2E2] bg-white dark:bg-[#333336] border border-black/[0.1] dark:border-white/[0.1] hover:bg-black/[0.03] dark:hover:bg-white/[0.06]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-8 px-4 rounded-md text-[13px] font-medium bg-[#C42B1C] hover:bg-[#A62216] text-white"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
};
