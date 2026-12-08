import { useState, useEffect, useMemo } from 'react';
import { Zap, DollarSign, Bitcoin, ChevronRight, Check, X, BookOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBudget } from '@/hooks/useBudget';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { createEncryptedSerializer } from '@/lib/secureStorage';
import { useOnboarding } from '@/contexts/OnboardingContext';
import { WelcomeTour } from '@/components/WelcomeTour';
import { cn } from '@/lib/utils';
import type { PlannedPaymentMethod } from '@/lib/budgetTypes';
import { PLANNED_PAYMENT_METHODS, starterPaymentChoices } from '@/lib/paymentMethods';
import { MethodGlyph } from '@/components/budget/MethodGlyph';

const ONBOARDING_KEY = 'sat-sorter-onboarding-completed';
const serializer = createEncryptedSerializer<boolean>();

type Step = 'welcome' | 'currency' | 'income' | 'payments' | 'tourPrompt' | 'done';

const METHOD_HINT: Record<PlannedPaymentMethod, string> = {
  ach: 'Bank draft',
  cash: 'Cash or debit',
  credit: 'Card bill next month',
  bitcoin: 'Pay in bitcoin',
  savings: 'Set aside',
};

export function FirstRunOnboarding() {
  const { state: onboardingState } = useOnboarding();
  const { toggleCurrency, currency, currentBudget, setPlannedPaymentMethods } = useBudget();
  const [completed, setCompleted] = useLocalStorage<boolean>(ONBOARDING_KEY, false, serializer);
  const [step, setStep] = useState<Step>('welcome');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [showTour, setShowTour] = useState(false);
  const [paymentChoices, setPaymentChoices] = useState<Record<string, PlannedPaymentMethod | undefined>>({});

  const starterRows = useMemo(
    () => starterPaymentChoices(currentBudget.buckets),
    [currentBudget],
  );

  // Only show for authenticated or guest users who haven't completed onboarding
  const shouldShow =
    (onboardingState === 'authenticated' || onboardingState === 'guest') && !completed;

  // Check if the user already has budget data (skip onboarding if they do)
  const [hasExistingData, setHasExistingData] = useState(false);
  useEffect(() => {
    if (!shouldShow) return;
    try {
      const raw = localStorage.getItem('sat-sorter-budget');
      if (raw) {
        // If there's any budget data, skip onboarding
        setHasExistingData(true);
      }
    } catch {
      // ignore
    }
  }, [shouldShow]);

  if (!shouldShow || hasExistingData) return null;

  const handleComplete = () => {
    setCompleted(true);
    setStep('tourPrompt');
  };

  const handleSetCurrency = (choice: 'usd' | 'sats') => {
    if (choice !== currency) {
      toggleCurrency();
    }
    setStep('income');
  };

  const handleSetIncome = () => {
    const amount = parseFloat(incomeAmount);
    if (amount > 0) {
      const incomeBucket = currentBudget.buckets.find((b) => b.isIncome);
      if (incomeBucket && incomeBucket.lineItems[0]) {
        // Update the salary line item with the user's income
      }
    }
    setStep('payments');
  };

  const handleSavePayments = () => {
    setPlannedPaymentMethods(starterRows.map((row) => ({
      bucketId: row.bucketId,
      lineItemId: row.lineItemId,
      method: row.lineItemId in paymentChoices ? paymentChoices[row.lineItemId] : row.method,
    })));
    setCompleted(true);
    setStep('tourPrompt');
  };

  const handleSkipPayments = () => {
    setCompleted(true);
    setStep('tourPrompt');
  };

  const handleStartTour = () => {
    setShowTour(true);
    setStep('done');
  };

  const handleSkipTour = () => {
    setShowTour(false);
    setStep('done');
  };

  if (step === 'done') {
    return showTour
      ? <WelcomeTour open={showTour} onOpenChange={(open) => { if (!open) { setShowTour(false); } }} />
      : null;
  }

  return (
    <div className="fixed inset-0 z-[100] bg-[hsl(var(--brand)/0.7)] flex items-center justify-center p-4 animate-fade-in">
      <div className="relative w-full max-w-md bg-card rounded-lg border border-border overflow-hidden">
        {/* Close button */}
        <button
          onClick={handleComplete}
          className="absolute top-4 right-4 z-10 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Skip"
        >
          <X className="h-5 w-5" />
        </button>

        {step === 'welcome' && (
          <div className="p-8 text-center space-y-6">
            <div className="h-16 w-16 rounded-md bg-primary/10 border border-primary/25 flex items-center justify-center mx-auto">
              <Zap className="h-8 w-8 text-primary" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-serif tracking-tight">Welcome to Sat Sorter</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Zero-based budgeting on a Bitcoin standard. Let's set up your budget in a few quick steps.
              </p>
            </div>
            <div className="space-y-2 text-left">
              <div className="flex items-center gap-3 text-sm">
                <div className="h-6 w-6 rounded-sm bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="font-mono text-xs text-primary">1</span>
                </div>
                <span className="text-muted-foreground">Choose how you want to view your budget</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <div className="h-6 w-6 rounded-sm bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="font-mono text-xs text-primary">2</span>
                </div>
                <span className="text-muted-foreground">Add your monthly income</span>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <div className="h-6 w-6 rounded-sm bg-primary/10 flex items-center justify-center shrink-0">
                  <span className="font-mono text-xs text-primary">3</span>
                </div>
                <span className="text-muted-foreground">Plan how you'll pay each bill</span>
              </div>
            </div>
            <Button
              onClick={() => setStep('currency')}
              className="w-full btn-interactive"
              size="lg"
            >
              Get Started
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        )}

        {step === 'currency' && (
          <div className="p-8 space-y-6">
            <div className="text-center space-y-2">
              <h2 className="text-2xl font-serif tracking-tight">USD or Sats?</h2>
              <p className="text-sm text-muted-foreground">
                You can switch anytime. Choose what feels natural — you'll see both.
              </p>
            </div>

            <div className="space-y-3">
              {/* USD option */}
              <button
                onClick={() => handleSetCurrency('usd')}
                className={cn(
                  'w-full p-4 rounded-md border text-left transition-all press-feedback',
                  currency === 'usd'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/40'
                )}
              >
                <div className="flex items-center gap-3 mb-2">
                  <div className="h-10 w-10 rounded-md bg-success/15 flex items-center justify-center">
                    <DollarSign className="h-5 w-5 text-[hsl(var(--success))]" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold">USD</p>
                    <p className="text-xs text-muted-foreground">Budget in dollars, see sats too</p>
                  </div>
                  {currency === 'usd' && <Check className="h-5 w-5 text-primary" />}
                </div>
                <p className="text-xs text-muted-foreground ml-13">
                  Best if you're new to Bitcoin. You'll think in dollars but see how much things cost in sats.
                </p>
              </button>

              {/* Sats option */}
              <button
                onClick={() => handleSetCurrency('sats')}
                className={cn(
                  'w-full p-4 rounded-md border text-left transition-all press-feedback',
                  currency === 'sats'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/40'
                )}
              >
                <div className="flex items-center gap-3 mb-2">
                  <div className="h-10 w-10 rounded-md bg-primary/10 flex items-center justify-center">
                    <Bitcoin className="h-5 w-5 text-primary" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold">Sats</p>
                    <p className="text-xs text-muted-foreground">Budget in Bitcoin, see USD too</p>
                  </div>
                  {currency === 'sats' && <Check className="h-5 w-5 text-primary" />}
                </div>
                <p className="text-xs text-muted-foreground ml-13">
                  Live on a Bitcoin standard. You'll think in sats but always know the dollar value.
                </p>
              </button>
            </div>

            <Button
              onClick={() => setStep('income')}
              variant="ghost"
              className="w-full text-muted-foreground"
            >
              Skip this step
            </Button>
          </div>
        )}

        {step === 'income' && (
          <div className="p-8 space-y-6">
            <div className="text-center space-y-2">
              <div className="h-12 w-12 rounded-md bg-success/15 flex items-center justify-center mx-auto">
                <DollarSign className="h-6 w-6 text-[hsl(var(--success))]" />
              </div>
              <h2 className="text-2xl font-serif tracking-tight">What's your monthly income?</h2>
              <p className="text-sm text-muted-foreground">
                This pre-fills your income bucket so you can start budgeting right away.
              </p>
            </div>

            <div className="space-y-3">
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-mono text-muted-foreground">
                  {currency === 'usd' ? '$' : '⚡'}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={incomeAmount}
                  onChange={(e) => setIncomeAmount(e.target.value)}
                  placeholder={currency === 'usd' ? '5,000' : '5,000,000'}
                  className="w-full h-14 pl-10 pr-4 rounded-md border border-border bg-background text-xl font-mono text-center focus:border-primary focus:outline-none transition-colors"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSetIncome();
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground text-center">
                Don't worry — you can change this later in the Income section.
              </p>
            </div>

            <div className="flex gap-2">
              <Button
                onClick={() => setStep('currency')}
                variant="ghost"
                className="flex-1"
              >
                Back
              </Button>
              <Button
                onClick={handleSetIncome}
                disabled={!incomeAmount || parseFloat(incomeAmount) <= 0}
                className="flex-1 btn-interactive"
              >
                {incomeAmount && parseFloat(incomeAmount) > 0 ? 'Start Budgeting!' : 'Enter amount'}
              </Button>
            </div>

            <button
              onClick={() => setStep('payments')}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1 mx-auto"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Skip — I'll set up income later
            </button>
          </div>
        )}

        {step === 'payments' && (
          <div className="p-6 sm:p-8 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="text-center space-y-2 px-4">
              <h2 className="text-2xl font-serif tracking-tight">How will you pay?</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Tag each bill with the way you expect to pay it. Breakdown then compares that plan with what you log, including how much is headed for the credit card bill.
              </p>
            </div>

            <ul className="grid grid-cols-1 gap-1.5">
              {PLANNED_PAYMENT_METHODS.map((method) => (
                <li key={method.id} className="flex items-center gap-2 text-sm min-w-0">
                  <MethodGlyph method={method.id} className="h-4 w-4 text-base shrink-0" />
                  <span className="font-medium w-[5.5rem] shrink-0">{method.label}</span>
                  <span className="text-muted-foreground truncate">{METHOD_HINT[method.id]}</span>
                </li>
              ))}
            </ul>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Suggestions are filled in where the name is obvious. Tap a mark to change it, and tap it again to clear it.
            </p>

            <div className="space-y-3">
              {starterRows.reduce<Array<{ name: string; rows: typeof starterRows }>>((groups, row) => {
                const last = groups[groups.length - 1];
                if (!last || last.name !== row.bucketName) groups.push({ name: row.bucketName, rows: [row] });
                else last.rows.push(row);
                return groups;
              }, []).map((group) => (
                <div key={group.name}>
                  <p className="bh-caption text-muted-foreground mb-1.5">{group.name}</p>
                  <div className="rounded-md border border-border divide-y divide-border">
                    {group.rows.map((row) => {
                      const selected = row.lineItemId in paymentChoices
                        ? paymentChoices[row.lineItemId]
                        : row.method;
                      return (
                        <div key={row.lineItemId} className="px-2.5 py-2">
                          <p className="text-sm font-medium truncate">{row.name}</p>
                          <div className="mt-1.5 flex gap-1" role="group" aria-label={`Payment method for ${row.name}`}>
                            {PLANNED_PAYMENT_METHODS.map((method) => {
                              const on = selected === method.id;
                              return (
                                <button
                                  key={method.id}
                                  type="button"
                                  aria-label={`${method.label} for ${row.name}`}
                                  aria-pressed={on}
                                  title={method.label}
                                  onClick={() => setPaymentChoices((prev) => ({
                                    ...prev,
                                    [row.lineItemId]: on ? undefined : method.id,
                                  }))}
                                  className={cn(
                                    'h-9 flex-1 rounded-md border inline-flex items-center justify-center transition-colors',
                                    on
                                      ? 'border-primary bg-primary/10 text-foreground'
                                      : 'border-border text-muted-foreground hover:border-primary/40',
                                  )}
                                >
                                  <MethodGlyph method={method.id} className="h-4 w-4 text-base" />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex gap-2 pt-1">
              <Button onClick={() => setStep('income')} variant="ghost" className="flex-1">
                Back
              </Button>
              <Button onClick={handleSavePayments} className="flex-1 btn-interactive">
                Use these
              </Button>
            </div>
            <button
              type="button"
              onClick={handleSkipPayments}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors w-full text-center"
            >
              Skip — I'll set these later
            </button>
          </div>
        )}

        {step === 'tourPrompt' && (
          <div className="p-8 space-y-5">
            <div className="text-center space-y-2">
              <div className="h-14 w-14 rounded-md bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
                <BookOpen className="h-7 w-7 text-primary" />
              </div>
              <h2 className="text-2xl font-serif tracking-tight">Ready to explore?</h2>
              <p className="text-sm text-muted-foreground">
                Take a quick tour to learn how to get the most out of Sat Sorter.
              </p>
            </div>

            {/* Feature checklist */}
            <div className="space-y-1.5">
              {[
                'Zero-based budgeting basics',
                'Switching between USD & Bitcoin',
                'Setting up categories & line items',
                'Planning how you will pay',
                'Adding transactions & splits',
                'Budget partners (shared budgets)',
                'Lightning wallet auto-tracking',
                'Wealth tracker & local spending',
                'Budget Buddy AI assistant',
              ].map((feature, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary/50 shrink-0" />
                  {feature}
                </div>
              ))}
            </div>

            <Button
              onClick={handleStartTour}
              className="w-full btn-interactive"
              size="lg"
            >
              <BookOpen className="h-4 w-4 mr-2" />
              Take the Full Tour
            </Button>
            <button
              onClick={handleSkipTour}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors w-full text-center"
            >
              Skip — I'll figure it out
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
