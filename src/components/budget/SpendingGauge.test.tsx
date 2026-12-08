import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { SpendingGauge } from './SpendingGauge';

describe('SpendingGauge', () => {
  it('paints a full segment when no fill is given', () => {
    const { container } = render(
      <SpendingGauge segments={[
        { id: 'a', value: 50, color: '#f00' },
        { id: 'b', value: 50, color: '#0a0' },
      ]} />,
    );
    // Track plus one solid arc per segment.
    expect(container.querySelectorAll('path')).toHaveLength(3);
  });

  it('draws the plan and a partial fill, and skips a zero fill', () => {
    const { container } = render(
      <SpendingGauge
        ariaLabel="Credit is over plan"
        segments={[
          { id: 'credit', value: 800, color: '#d9662e', fill: 910 / 800, label: 'Credit' },
          { id: 'cash', value: 200, color: '#7c8f6b', fill: 0, label: 'Cash/Debit' },
        ]}
      />,
    );
    const paths = container.querySelectorAll('path');
    // Track, credit plan, credit fill, cash plan. Cash has nothing logged.
    expect(paths).toHaveLength(4);
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Credit is over plan');
    expect(container.querySelector('title')?.textContent).toBe('Credit');
  });
});
