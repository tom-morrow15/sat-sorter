import { useMemo, useState } from 'react';
import { useSeoMeta } from '@unhead/react';
import {
  Home, Car, Utensils, Heart, PiggyBank, Wallet, ShoppingBag, Briefcase,
  GraduationCap, Plane, Gift, Music, Dumbbell, Baby, Dog, Stethoscope,
  TrendingUp, TrendingDown, Minus, type LucideIcon,
} from 'lucide-react';
import { BudgetHeader } from '@/components/budget/BudgetHeader';
import { MethodGlyph } from '@/components/budget/MethodGlyph';
import { SpendingGauge } from '@/components/budget/SpendingGauge';
import { WalletModalControlled } from '@/components/budget/WalletModalControlled';
import { useBudget } from '@/hooks/useBudget';
import { deriveBudgetTotals, percentUsed } from '@/lib/budgetSelectors';
import { derivePaymentMethodBreakdown, paymentGaugeModel } from '@/lib/paymentMethods';
import { formatSats, usdToSats } from '@/hooks/useBitcoinPrice';
import { useBitcoinPrice } from '@/hooks/useBitcoinPrice';
import { formatMonth } from '@/lib/budgetTypes';
import { cn } from '@/lib/utils';

const iconMap: Record<string, LucideIcon> = {
  home: Home, car: Car, utensils: Utensils, heart: Heart, 'piggy-bank': PiggyBank,
  wallet: Wallet, 'shopping-bag': ShoppingBag, briefcase: Briefcase,
  'graduation-cap': GraduationCap, plane: Plane, gift: Gift, music: Music,
  dumbbell: Dumbbell, baby: Baby, dog: Dog, stethoscope: Stethoscope,
};

export default function SpendingBreakdownPage() {
  const { currentBudget, currency, currentMonth, toggleCurrency, setCurrentMonth, fullState } = useBudget();
  const { data: priceData } = useBitcoinPrice();
  const [showWalletModal, setShowWalletModal] = useState(false);

  useSeoMeta({ title: 'Spending Breakdown - Sat Sorter', description: 'See your spending breakdown by category.' });

  const handlePreviousMonth = () => {
    const [year, month] = currentMonth.split('-').map(Number);
    const newDate = new Date(year, month - 2);
    setCurrentMonth(`${newDate.getFullYear()}-${String(newDate.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleNextMonth = () => {
    const [year, month] = currentMonth.split('-').map(Number);
    const newDate = new Date(year, month);
    setCurrentMonth(`${newDate.getFullYear()}-${String(newDate.getMonth() + 1).padStart(2, '0')}`);
  };

  const btcPrice = priceData?.usdPerBtc ?? 0;

  const breakdownData = useMemo(() => {
    const totals = deriveBudgetTotals(currentBudget, btcPrice);
    return totals.expenseBuckets
      .map((bucket) => ({
        id: bucket.id, name: bucket.name, color: bucket.color, icon: bucket.icon,
        spentUsd: bucket.spentUsd, plannedUsd: bucket.budgetedUsd,
      }))
      .filter((item) => item.spentUsd > 0 || item.plannedUsd > 0)
      .sort((a, b) => b.spentUsd - a.spentUsd);
  }, [currentBudget, btcPrice]);

  const totalSpentUsd = useMemo(() => breakdownData.reduce((sum, item) => sum + item.spentUsd, 0), [breakdownData]);

  const paymentSlices = useMemo(
    () => derivePaymentMethodBreakdown(currentBudget, btcPrice),
    [currentBudget, btcPrice],
  );
  const paymentGauge = useMemo(() => paymentGaugeModel(paymentSlices), [paymentSlices]);

  const toDisplay = (usd: number): { value: number; label: string } => {
    if (currency === 'usd') {
      return {
        value: usd,
        label: usd.toLocaleString('en-US', {
          style: 'currency', currency: 'USD',
          minimumFractionDigits: usd >= 1000 ? 0 : 2,
          maximumFractionDigits: usd >= 1000 ? 0 : 2,
        }),
      };
    }
    const sats = btcPrice ? usdToSats(usd, btcPrice) : 0;
    return { value: sats, label: `${formatSats(sats)} sats` };
  };

  const totalLoggedDisplay = toDisplay(paymentGauge.totalLoggedUsd);
  const totalPlannedDisplay = toDisplay(paymentGauge.totalPlannedUsd);
  const gaugeSegments = paymentGauge.segments.map((segment) => ({
    id: segment.id,
    color: segment.color,
    value: toDisplay(segment.value).value,
    fill: segment.fill,
    label: segment.label,
  }));
  const gaugeLabel = paymentSlices
    .map((slice) => {
      const logged = toDisplay(slice.spentUsd).label;
      const planned = toDisplay(slice.plannedUsd).label;
      return `${slice.label}: ${logged} logged of ${planned} planned`;
    })
    .join('. ');

  const monthLabel = useMemo(() => {
    const [year, month] = currentMonth.split('-').map(Number);
    return new Date(year, month - 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }, [currentMonth]);

  const trendData = useMemo(() => {
    const [year, month] = currentMonth.split('-').map(Number);
    const prevDate = new Date(year, month - 2);
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const prevBudget = fullState.budgets.find((b) => b.month === prevMonth);
    if (!prevBudget) return null;
    const prevTotals = deriveBudgetTotals(prevBudget, btcPrice);
    const prevSpent = prevTotals.spentUsd;
    const currentSpent = totalSpentUsd;
    if (prevSpent === 0) return null;
    const diff = currentSpent - prevSpent;
    const pctChange = Math.round((diff / prevSpent) * 100);
    return {
      prevMonth, prevMonthLabel: formatMonth(prevMonth),
      prevSpent, currentSpent, diff, pctChange,
      isUp: diff > 0, isFlat: Math.abs(pctChange) < 2,
    };
  }, [fullState.budgets, currentMonth, btcPrice, totalSpentUsd]);

  return (
    <div className="min-h-screen bg-background">
      <BudgetHeader
        buckets={currentBudget.buckets}
        currentMonth={currentMonth}
        currency={currency}
        onToggleCurrency={toggleCurrency}
        onPreviousMonth={handlePreviousMonth}
        onNextMonth={handleNextMonth}
        onOpenWallet={() => setShowWalletModal(true)}
        onSelectMonth={setCurrentMonth}
      />

      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-5 pb-6">
        <div className="mb-4">
          <p className="bh-caption text-muted-foreground mb-1">Analysis</p>
          <h1 className="font-serif text-3xl leading-none">Breakdown</h1>
        </div>

        {paymentSlices.length === 0 ? (
          <div className="surface-card text-center py-16 px-6 animate-slide-in-up" style={{ animationFillMode: 'both' }}>
            <p className="text-muted-foreground text-sm">No spending data yet for {monthLabel}.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Gauge card — arc sized by planned method, filled by what was logged */}
            <section className="bh-card px-4 sm:px-5 pt-6 pb-4 animate-slide-in-up" style={{ animationFillMode: 'both' }}>
              <p className="bh-caption text-muted-foreground text-center">
                {monthLabel}
              </p>
              <div className="mt-4">
                <SpendingGauge
                  segments={gaugeSegments}
                  size={320}
                  thickness={24}
                  gap={3}
                  ariaLabel={gaugeLabel || 'Payment method breakdown'}
                >
                  <p className="bh-caption text-muted-foreground">Logged</p>
                  <p className="text-3xl sm:text-4xl font-mono mt-1 leading-none">
                    {totalLoggedDisplay.label}
                  </p>
                  {paymentGauge.totalPlannedUsd > 0 && (
                    <p className="font-mono text-xs text-muted-foreground mt-2">
                      of {totalPlannedDisplay.label} planned
                    </p>
                  )}
                </SpendingGauge>
              </div>

              <h2 className="bh-caption text-muted-foreground text-left mt-1 mb-1">Planned vs logged</h2>
              <ul className="divide-y divide-border">
                {paymentSlices.map((slice) => {
                  const planned = toDisplay(slice.plannedUsd);
                  const logged = toDisplay(slice.spentUsd);
                  const gap = toDisplay(Math.abs(slice.remainingUsd));
                  const percent = slice.plannedUsd > 0
                    ? Math.min(100, Math.round((slice.spentUsd / slice.plannedUsd) * 100))
                    : slice.spentUsd > 0 ? 100 : 0;
                  return (
                    <li key={slice.id} className="py-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden
                          className="h-8 w-1 rounded-sm shrink-0"
                          style={{ backgroundColor: slice.color }}
                        />
                        <MethodGlyph method={slice.id} className="h-5 w-5 text-lg shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{slice.label}</p>
                          <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                            {planned.label} planned
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={cn('font-mono text-sm', slice.isOver && 'text-destructive')}>
                            {logged.label}
                          </p>
                          <p className={cn(
                            'font-mono text-[11px] mt-0.5',
                            slice.isOver ? 'text-destructive' : 'text-muted-foreground',
                          )}>
                            {slice.isOver ? `${gap.label} over` : `${gap.label} left`}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 ml-[1.65rem] h-1 bh-track">
                        <div
                          className="h-full bh-fill"
                          style={{
                            width: `${percent}%`,
                            backgroundColor: slice.isOver ? 'hsl(var(--destructive))' : slice.color,
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="text-[11px] leading-relaxed text-muted-foreground pt-2">
                Savings fills when you log a transfer with that method. That money is set aside, and the slice still shows planned versus logged.
              </p>
            </section>

            {/* Trend card */}
            {trendData && (
              <section className="bh-card p-4 animate-slide-in-up" style={{ animationDelay: '0.1s', animationFillMode: 'both' }}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="bh-caption text-muted-foreground">vs Last Month</p>
                    <p className="text-xs text-muted-foreground mt-1">{trendData.prevMonthLabel}</p>
                  </div>
                  <div className="text-right">
                    <div className="flex items-center gap-1.5 justify-end">
                      {trendData.isFlat ? (
                        <Minus className="h-4 w-4 text-muted-foreground" />
                      ) : trendData.isUp ? (
                        <TrendingUp className="h-4 w-4 text-destructive" />
                      ) : (
                        <TrendingDown className="h-4 w-4 text-[hsl(var(--success))]" />
                      )}
                      <span className={`font-mono text-base ${
                        trendData.isFlat ? 'text-muted-foreground' : trendData.isUp ? 'text-destructive' : 'text-[hsl(var(--success))]'
                      }`}>
                        {trendData.isUp ? '+' : ''}{trendData.pctChange}%
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                      {toDisplay(trendData.diff).label} {trendData.isUp ? 'more' : 'less'}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* Category list */}
            {breakdownData.length > 0 && <section className="animate-slide-in-up" style={{ animationDelay: '0.15s', animationFillMode: 'both' }}>
              <div className="flex items-center justify-between mb-2.5 px-1">
                <h2 className="bh-caption text-muted-foreground">
                  Spending Categories
                </h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {breakdownData.length}
                </span>
              </div>
              <ul className="bh-card divide-y divide-border overflow-hidden">
                {breakdownData.map((item) => {
                  const Icon = iconMap[item.icon] || Wallet;
                  const spentDisplay = toDisplay(item.spentUsd);
                  const plannedDisplay = item.plannedUsd > 0 ? toDisplay(item.plannedUsd) : null;
                  const overBudget = item.plannedUsd > 0 && item.spentUsd > item.plannedUsd;
                  return (
                    <li key={item.id} className="relative flex items-center gap-3 py-3.5 pl-5 pr-4">
                      <span
                        aria-hidden
                        className="absolute left-0 top-0 bottom-0 w-1.5"
                        style={{ backgroundColor: item.color }}
                      />
                      <div
                        className="h-9 w-9 rounded-md flex items-center justify-center shrink-0 border"
                        style={{ backgroundColor: `${item.color}1f`, borderColor: `${item.color}55` }}
                      >
                        <Icon className="h-4 w-4" style={{ color: item.color }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">{item.name}</p>
                        {plannedDisplay && (
                          <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                            of {plannedDisplay.label} budgeted
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`font-mono text-sm ${overBudget ? 'text-destructive' : ''}`}>
                          {spentDisplay.label}
                        </p>
                        {plannedDisplay && (
                          <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                            {percentUsed(item.spentUsd, item.plannedUsd)}%
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>}
          </div>
        )}
      </main>

      {showWalletModal && (
        <WalletModalControlled open={showWalletModal} onOpenChange={setShowWalletModal} />
      )}
    </div>
  );
}
