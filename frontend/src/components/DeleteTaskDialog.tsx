import { useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { Checkbox } from './ui/checkbox';
import { Label } from './ui/label';

interface DeleteTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titles: string[];
  /** 其中已下载完成、本地有文件的任务数量 */
  completedCount: number;
  onConfirm: (deleteFile: boolean) => void;
}

/**
 * 删除下载任务确认框：默认只删除任务记录，勾选后才删除本地视频文件。
 */
export function DeleteTaskDialog({ open, onOpenChange, titles, completedCount, onConfirm }: DeleteTaskDialogProps) {
  const [deleteFile, setDeleteFile] = useState(false);

  useEffect(() => {
    if (open) setDeleteFile(false);
  }, [open]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{titles.length > 1 ? `删除 ${titles.length} 个任务？` : '删除这个任务？'}</AlertDialogTitle>
          <AlertDialogDescription>
            任务记录会从列表中移除，正在进行的下载会被停止。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-40 overflow-y-auto break-all text-sm">
          {titles.map((title, index) => <li key={index}>{title}</li>)}
        </ul>
        {completedCount > 0 && (
          <div className="flex items-center gap-2">
            <Checkbox
              id="delete-task-file"
              checked={deleteFile}
              onCheckedChange={(checked) => setDeleteFile(checked === true)}
            />
            <Label htmlFor="delete-task-file" className="text-sm font-normal">
              同时删除已下载的本地文件（无法恢复）
            </Label>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => onConfirm(deleteFile)}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
