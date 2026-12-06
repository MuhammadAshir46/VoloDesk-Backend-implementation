import * as React from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { useTaskMutations } from '@/hooks/useTasks';
import { cn } from '@/lib/cn';
import type { TaskSubtask } from '@/types/task';

export interface TaskSubtaskListProps {
  taskId: string;
  projectId: string;
  subtasks: TaskSubtask[];
  canManageSubtasks: boolean;
  isArchived: boolean;
}

export function TaskSubtaskList({
  taskId,
  projectId,
  subtasks,
  canManageSubtasks,
  isArchived,
}: TaskSubtaskListProps) {
  const { addSubtask, updateSubtask } = useTaskMutations(projectId);

  const [newTitle, setNewTitle] = React.useState('');
  const [newTitleError, setNewTitleError] = React.useState<string | null>(null);

  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState('');
  const [editingError, setEditingError] = React.useState<string | null>(null);

  const canMutate = canManageSubtasks && !isArchived;
  const doneCount = subtasks.filter((s) => s.done).length;

  const handleToggleDone = (subtask: TaskSubtask, nextDone: boolean) => {
    if (!canMutate) return;
    updateSubtask.mutate({
      taskId,
      subtaskId: subtask.id,
      done: nextDone,
    });
  };

  const handleStartEdit = (subtask: TaskSubtask) => {
    if (!canMutate) return;
    setEditingId(subtask.id);
    setEditingTitle(subtask.title);
    setEditingError(null);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditingTitle('');
    setEditingError(null);
  };

  const handleSaveEdit = async (subtask: TaskSubtask) => {
    if (!canMutate) return;
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingError('Subtask title cannot be empty');
      return;
    }
    if (trimmed.length > 200) {
      setEditingError('Title cannot exceed 200 characters');
      return;
    }
    if (trimmed === subtask.title) {
      handleCancelEdit();
      return;
    }

    try {
      await updateSubtask.mutateAsync({
        taskId,
        subtaskId: subtask.id,
        title: trimmed,
      });
      handleCancelEdit();
    } catch {
      // Error toast handled by useTaskMutations
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;

    const trimmed = newTitle.trim();
    if (!trimmed) {
      setNewTitleError('Enter a subtask title');
      return;
    }
    if (trimmed.length > 200) {
      setNewTitleError('Title cannot exceed 200 characters');
      return;
    }

    setNewTitleError(null);
    try {
      await addSubtask.mutateAsync({ taskId, title: trimmed });
      setNewTitle('');
    } catch {
      // Error toast handled by useTaskMutations
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-muted">
        <span className="tabular-nums">
          {doneCount} of {subtasks.length} completed
        </span>
      </div>

      {subtasks.length === 0 ? (
        <p className="rounded-input border border-border bg-surface px-3 py-3 text-xs text-muted">
          No subtasks yet.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-input border border-border bg-white">
          {subtasks.map((subtask) => {
            const isEditing = editingId === subtask.id;

            return (
              <li key={subtask.id} className="px-3 py-2.5">
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Input
                        value={editingTitle}
                        maxLength={200}
                        disabled={updateSubtask.isPending}
                        aria-label="Edit subtask title"
                        error={editingError ?? undefined}
                        onChange={(e) => {
                          setEditingTitle(e.target.value);
                          if (editingError) setEditingError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveEdit(subtask);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            handleCancelEdit();
                          }
                        }}
                        className="h-8 text-xs"
                        containerClassName="flex-1"
                      />
                      <button
                        type="button"
                        aria-label="Save subtask"
                        disabled={updateSubtask.isPending}
                        onClick={() => {
                          void handleSaveEdit(subtask);
                        }}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-button border border-border bg-white text-primary transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel edit"
                        disabled={updateSubtask.isPending}
                        onClick={handleCancelEdit}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-button border border-border bg-white text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <Checkbox
                        checked={subtask.done}
                        disabled={!canMutate}
                        ariaLabel={`Mark "${subtask.title}" as ${subtask.done ? 'incomplete' : 'complete'}`}
                        onCheckedChange={(checked) =>
                          handleToggleDone(subtask, checked)
                        }
                      />
                      <span
                        className={cn(
                          'min-w-0 flex-1 break-words text-sm',
                          subtask.done
                            ? 'text-muted line-through'
                            : 'text-text',
                        )}
                      >
                        {subtask.title}
                      </span>
                    </div>

                    {canMutate && (
                      <button
                        type="button"
                        aria-label={`Edit subtask "${subtask.title}"`}
                        onClick={() => handleStartEdit(subtask)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canMutate && (
        <form onSubmit={handleAddSubmit} noValidate className="flex items-start gap-2">
          <Input
            type="text"
            value={newTitle}
            maxLength={200}
            disabled={addSubtask.isPending}
            placeholder="Add a subtask..."
            aria-label="New subtask title"
            error={newTitleError ?? undefined}
            onChange={(e) => {
              setNewTitle(e.target.value);
              if (newTitleError) setNewTitleError(null);
            }}
            className="h-9 text-sm"
            containerClassName="flex-1"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={addSubtask.isPending}
            disabled={addSubtask.isPending}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            className="h-9"
          >
            Add
          </Button>
        </form>
      )}

      <p className="text-xs text-muted">
        Subtask deletion is not supported in this release.
      </p>
    </div>
  );
}
