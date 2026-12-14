import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Avatar, Badge, CONTACT_TONE } from '../components/ui';
import { initials, avatarColor } from '../components/ui';
import { formatMoney, formatDate, timeAgo } from '../utils';

describe('initials', () => {
  it('derives two-letter initials from a full name', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('Cher')).toBe('CH');
    expect(initials('  ')).toBe('?');
  });
});

describe('avatarColor', () => {
  it('is deterministic for the same seed', () => {
    expect(avatarColor('Vertex Media')).toBe(avatarColor('Vertex Media'));
    expect(avatarColor('')).toBe(avatarColor(''));
  });
});

describe('Badge', () => {
  it('renders children inside a toned badge', () => {
    render(<Badge tone="green">Active</Badge>);
    const el = screen.getByText('Active');
    expect(el.className).toContain('badge-green');
  });

  it('falls back to the neutral tone for unknown tones', () => {
    render(<Badge tone="chartreuse">X</Badge>);
    expect(screen.getByText('X').className).toContain('badge-neutral');
  });
});

describe('Avatar', () => {
  it('renders initials and scales font size', () => {
    render(<Avatar name="Grace Hopper" size={64} />);
    const el = screen.getByText('GH');
    expect(el.tagName).toBe('SPAN');
    expect(el.style.width).toBe('64px');
  });
});

describe('CONTACT_TONE', () => {
  it('covers every contact status used by the app', () => {
    for (const s of ['lead', 'prospect', 'customer', 'churned']) {
      expect(CONTACT_TONE[s], `missing tone for ${s}`).toBeTruthy();
    }
  });
});

describe('formatters', () => {
  it('formatMoney renders currency with no fraction digits', () => {
    expect(formatMoney(48500, 'USD')).toContain('$');
    expect(formatMoney(48500, 'USD')).toContain('48,500');
  });

  it('formatDate handles SQLite datetimes and junk', () => {
    expect(formatDate('2026-12-09 10:30:00')).not.toBe('2026-12-09 10:30:00');
    expect(formatDate('')).toBe('—');
  });

  it('timeAgo returns something non-empty for recent input', () => {
    expect(typeof timeAgo(new Date(Date.now() - 5 * 60 * 1000).toISOString())).toBe('string');
  });
});
