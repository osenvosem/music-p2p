import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsPage } from '../src/components/settings/SettingsPage';
import { useSettingsStore } from '../src/stores/settingsStore';

describe('SettingsPage theme section', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
  });

  it('renders the three theme options', () => {
    render(<SettingsPage />);
    expect(screen.getByText('System')).toBeTruthy();
    expect(screen.getByText('Light')).toBeTruthy();
    expect(screen.getByText('Dark')).toBeTruthy();
  });

  it('switches to dark when the Dark option is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Dark'));
    expect(useSettingsStore.getState().theme).toBe('dark');
  });
});
