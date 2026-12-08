import { useRef, useState, type ChangeEvent } from 'react';
import {
  Download,
  Upload,
  Cloud,
  CloudOff,
  RefreshCw,
  AlertCircle,
  Shield,
  Key,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import { Progress } from '@/components/ui/progress';
import { useToast } from '@/hooks/useToast';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useBudgetBackup } from '@/hooks/useBudgetBackup';
import { useBudgetContext } from '@/contexts/BudgetContext';
import { mergeImportedBudget } from '@/lib/budgetBackup/rules';
import { MANIFEST_KEY } from '@/lib/budgetBackup/protocol';
import type { BudgetState } from '@/lib/budgetTypes';
import { downloadTextFile, nativeFileAccept } from '@/lib/nativeFiles';
import { PartnerTransferBar } from '@/components/budget/ManagePartnersDialog';

interface BackupRestoreDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

function when(ms?: number): string {
  if (!ms) return 'Not confirmed yet';
  return new Date(ms).toLocaleString();
}

export function BackupRestoreDialog({ open, onOpenChange }: BackupRestoreDialogProps) {
  const { toast } = useToast();
  const { user } = useCurrentUser();
  const { state, setState } = useBudgetContext();
  const { snapshot, backupNow, restoreNow, publishState } = useBudgetBackup();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'backup' | 'restore' | 'import' | null>(null);

  const handleExport = async () => {
    const hasBudgetKey = Boolean(state.budgetKeypair?.budgetNsec);
    const filename = `sat-sorter-backup-${new Date().toISOString().split('T')[0]}.json`;
    try {
      await downloadTextFile(filename, JSON.stringify(state, null, 2), 'application/json');
    } catch (error) {
      const cancelled = error instanceof Error && /cancel/i.test(error.message);
      if (cancelled) return;
      toast({
        title: 'Export failed',
        description: error instanceof Error ? error.message : 'Could not save the backup file.',
        variant: 'destructive',
      });
      return;
    }
    toast({
      title: 'Backup exported',
      description: hasBudgetKey
        ? 'This file contains your budget private key. Store it offline. Anyone with the file can read the shared budget.'
        : 'Your budget was downloaded as a JSON file.',
    });
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy('import');
    try {
      const data = JSON.parse(await file.text()) as BudgetState;
      if (!data.budgets || !Array.isArray(data.budgets)) throw new Error('Invalid backup file format');
      const merged = mergeImportedBudget(state, data);
      setState(merged.state);
      if (user && merged.changedMonths.length > 0) {
        await publishState(merged.state, [...merged.changedMonths, MANIFEST_KEY]);
      }
      toast({
        title: 'Backup merged',
        description: merged.changedMonths.length
          ? `Kept the newest copy of each month. ${merged.changedMonths.length} month${merged.changedMonths.length === 1 ? '' : 's'} queued to publish.`
          : 'Every imported month was already older than the copy on this phone.',
      });
    } catch (error) {
      toast({
        title: 'Import failed',
        description: error instanceof Error ? error.message : 'Could not read backup file.',
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleBackup = async () => {
    setBusy('backup');
    const ok = await backupNow();
    setBusy(null);
    toast(ok
      ? { title: 'Backup confirmed', description: 'A private relay, or at least two public relays, accepted the save.' }
      : { title: 'Backup still pending', description: snapshot.lastError || 'The save stays on this phone and will retry.', variant: 'destructive' });
  };

  const handleRestore = async () => {
    setBusy('restore');
    const result = await restoreNow();
    setBusy(null);
    if (!result) {
      toast({ title: 'Restore needs a signer', description: 'Log in with a signer that can decrypt NIP-44.', variant: 'destructive' });
      return;
    }
    if (result.missing.length > 0) {
      toast({
        title: 'Some months are missing',
        description: `${result.missing.join(', ')} did not arrive. Nothing newer on this phone was overwritten.`,
        variant: 'destructive',
      });
      return;
    }
    toast({
      title: result.applied.length ? 'Restored newer months' : 'This phone is already current',
      description: result.applied.length
        ? `${result.applied.length} month${result.applied.length === 1 ? '' : 's'} replaced an older local copy.`
        : 'No relay copy was newer than the months on this phone.',
    });
  };

  const progressValue = snapshot.progress && snapshot.progress.total > 0
    ? Math.round((snapshot.progress.done / snapshot.progress.total) * 100)
    : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cloud className="h-5 w-5" />
            Backup &amp; Sync
          </DialogTitle>
          <DialogDescription>
            Each month is encrypted on this phone, then sent to your relays. It counts as synced only after a private relay accepts it, or at least two public relays do.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <Alert className="border-green-500/30 bg-green-50 dark:bg-green-950/30">
            <Shield className="h-4 w-4 text-green-600" />
            <AlertDescription className="text-green-800 dark:text-green-200">
              Relays only store scrambled data. A failed send stays queued on this phone and retries, including after you reopen the app.
            </AlertDescription>
          </Alert>

          {!user ? (
            <div className="p-4 border rounded-lg text-center">
              <CloudOff className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Log in with Nostr to back up this budget.</p>
            </div>
          ) : !snapshot.canSync ? (
            <div className="p-4 border rounded-lg text-center">
              <AlertCircle className="h-8 w-8 mx-auto mb-2 text-amber-500" />
              <p className="text-sm text-muted-foreground">This signer cannot encrypt. Try Amber, a bunker, or a key login.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3 p-3 border rounded-lg">
                <div>
                  <p className="text-sm font-medium">{snapshot.text}</p>
                  <p className="text-xs text-muted-foreground">
                    Last confirmed {snapshot.lastConfirmedAt ? when(snapshot.lastConfirmedAt) : 'never'}
                  </p>
                </div>
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{snapshot.state}</span>
              </div>

              <PartnerTransferBar />
              {snapshot.progress && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">
                    {snapshot.progress.label} {snapshot.progress.done} / {snapshot.progress.total}
                  </p>
                  <Progress value={progressValue} />
                </div>
              )}

              {snapshot.lastError && <p className="text-xs text-destructive">{snapshot.lastError}</p>}

              <Button onClick={handleBackup} disabled={busy !== null} className="w-full">
                {busy === 'backup' ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                Back up everything now
              </Button>

              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">Months</h3>
                {snapshot.months.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No months recorded in the backup queue yet.</p>
                ) : snapshot.months.map((month) => (
                  <div key={month.month} className="flex items-start justify-between gap-3 rounded-md border border-border/50 px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{month.month}</p>
                      <p className="text-xs text-muted-foreground">{month.detail}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-medium capitalize">{month.state}</p>
                      <p className="text-[11px] text-muted-foreground">{when(month.confirmedAt)}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">Last relay results</h3>
                {snapshot.relayResults.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No publish attempt yet this session.</p>
                ) : snapshot.relayResults.map((ack) => (
                  <div key={ack.url} className="flex items-start justify-between gap-3 text-xs">
                    <span className="font-mono truncate">{hostOf(ack.url)}{ack.private ? ' · private' : ''}</span>
                    <span className={ack.ok ? 'text-green-600' : 'text-destructive'}>
                      {ack.ok ? 'OK' : (ack.message || 'failed')}
                    </span>
                  </div>
                ))}
              </div>

              {snapshot.missingMonths.length > 0 && (
                <div className="rounded-md border border-destructive/40 p-3 space-y-2">
                  <p className="text-sm">Missing from relays: {snapshot.missingMonths.join(', ')}</p>
                  <Button variant="outline" size="sm" onClick={handleRestore} disabled={busy !== null}>
                    {busy === 'restore' ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
                    Retry missing months
                  </Button>
                </div>
              )}

              <Button variant="outline" onClick={handleRestore} disabled={busy !== null} className="w-full">
                {busy === 'restore' ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
                Restore newer months
              </Button>
            </div>
          )}

          <Separator />

          <div className="space-y-3">
            <h3 className="font-semibold flex items-center gap-2">
              <Download className="h-4 w-4" />
              JSON file
            </h3>
            <p className="text-sm text-muted-foreground">
              A file on this device is the fallback when relays are out of reach. Import keeps the newer copy of each month and queues it to publish.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={handleExport}>
                {state.budgetKeypair ? <Key className="h-4 w-4 mr-2 text-amber-500" /> : <Download className="h-4 w-4 mr-2" />}
                Export file
              </Button>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={nativeFileAccept('.json,application/json', 'application/json,.json,text/plain')}
                  onChange={handleImport}
                  className="hidden"
                />
                <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy !== null} className="w-full">
                  {busy === 'import' ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                  Import file
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
