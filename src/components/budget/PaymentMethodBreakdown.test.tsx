import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MonthlyBudget } from '@/lib/budgetTypes';
import { derivePaymentMethodBreakdown } from '@/lib/paymentMethods';
import { PaymentMethodBreakdown } from './PaymentMethodBreakdown';

const budget: MonthlyBudget = {
  id: 'm',
  month: '2026-12',
  buckets: [{
    id: 'food',
    name: 'Food',
    color: '#000',
    icon: 'utensils',
    isIncome: false,
    order: 0,
    lineItems: [
      { id: 'night', name: 'Date night', plannedAmount: 0, plannedAmountUsd: 800, order: 0, plannedPaymentMethod: 'credit' },
      { id: 'rent', name: 'Rent', plannedAmount: 0, plannedAmountUsd: 1800, order: 1, plannedPaymentMethod: 'ach' },
    ],
  }],
  transactions: [
    {
      id: 'citi',
      amount: 1,
      amountUsd: 500,
      description: 'Date night',
      date: '2026-12-03T12:00:00Z',
      lineItemId: 'night',
      bucketId: 'food',
      isIncome: false,
      paymentMethod: 'Citi Credit Card',
    },
  ],
};

function renderList() {
  return render(
    <PaymentMethodBreakdown
      slices={derivePaymentMethodBreakdown(budget, 100_000)}
      budget={budget}
      btcPrice={100_000}
      formatMoney={(usd) => `$${usd.toFixed(2)}`}
    />,
  );
}

describe('PaymentMethodBreakdown', () => {
  it('opens and closes the transactions for a method', async () => {
    const user = userEvent.setup();
    renderList();
    const credit = screen.getByRole('button', { name: /Credit/ });
    expect(credit).toHaveAttribute('aria-expanded', 'false');

    await user.click(credit);
    expect(credit).toHaveAttribute('aria-expanded', 'true');
    const region = screen.getByRole('region', { name: /Credit/ });
    expect(region).toHaveTextContent('Date night');
    expect(region).toHaveTextContent('Dec 3 · Food · Date night');
    expect(region).toHaveTextContent('Citi Credit Card');
    expect(region).toHaveTextContent('$500.00');

    credit.focus();
    await user.keyboard('{Enter}');
    expect(credit).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Citi Credit Card')).not.toBeInTheDocument();
  });

  it('says when a method has a plan and no transactions', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: /ACH/ }));
    expect(screen.getByText('Nothing logged with ACH this month.')).toBeInTheDocument();
  });
});
