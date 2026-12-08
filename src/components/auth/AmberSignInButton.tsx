import { useState } from 'react';
import { AlertTriangle, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLoginActions } from '@/hooks/useLoginActions';
import { isAndroidApp } from '@/lib/platform';

interface AmberSignInButtonProps {
  disabled?: boolean;
  onSuccess: () => void;
}

/**
 * NIP-55 sign-in. Rendered only in the Android app — the website has no Amber intent.
 */
export function AmberSignInButton({ disabled, onSuccess }: AmberSignInButtonProps) {
  const login = useLoginActions();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isAndroidApp()) return null;

  const handleClick = async () => {
    setError(null);
    setPending(true);
    try {
      await login.amber();
      onSuccess();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Amber sign-in failed';
      if (/cancel/i.test(message)) {
        setError('Amber sign-in was cancelled.');
      } else {
        setError(message);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-3">
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        onClick={handleClick}
        disabled={disabled || pending}
        className="w-full h-12 text-base font-semibold"
      >
        <Shield className="h-4 w-4 mr-2" />
        {pending ? 'Waiting for Amber...' : 'Sign in with Amber'}
      </Button>
      <p className="text-xs text-muted-foreground text-center">
        Your key stays in Amber. Allow encrypt and decrypt when it asks, or each budget save will ask again.
      </p>
    </div>
  );
}
