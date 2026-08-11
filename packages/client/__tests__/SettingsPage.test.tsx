import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsPage } from '../src/components/settings/SettingsPage';
import i18n from '../src/i18n';

const mockToggle = vi.fn();
const mockSetTheme = vi.fn();
const mockSetVisibleTypes = vi.fn();

const mockSettingsState = {
  visibleReleaseTypes: [] as string[],
  toggleReleaseType: mockToggle,
  setVisibleTypes: mockSetVisibleTypes,
  theme: 'system' as const,
  resolvedTheme: 'light' as const,
  setTheme: mockSetTheme,
};

vi.mock('../src/stores/settingsStore', () => ({
  useSettingsStore: (selector: (state: typeof mockSettingsState) => unknown) =>
    selector(mockSettingsState),
}));

vi.mock('../src/lib/discography', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/discography')>();
  return {
    ...actual,
    TOGGLEABLE_SECTIONS: [{ slug: 'live', label: 'releaseType.live' }],
  };
});

describe('SettingsPage theme section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettingsState.theme = 'system';
    mockSettingsState.resolvedTheme = 'light';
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
    expect(mockSetTheme).toHaveBeenCalledWith('dark');
  });
});

describe('SettingsPage language switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a language select with all 20 languages', async () => {
    render(<SettingsPage />);
    const select = screen.getByLabelText('Language');
    expect(select).toBeTruthy();
    expect(select.querySelectorAll('option')).toHaveLength(20);
  });

  it('calls i18n.changeLanguage when a language is selected', async () => {
    const spy = vi.spyOn(i18n, 'changeLanguage').mockResolvedValue(i18n as never);
    render(<SettingsPage />);
    const select = screen.getByLabelText('Language') as HTMLSelectElement;
    select.value = 'es';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(spy).toHaveBeenCalledWith('es');
    spy.mockRestore();
  });
});

describe('SettingsPage discography select-all', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects all toggleable sections when Select all is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Select all'));
    expect(mockSetVisibleTypes).toHaveBeenCalledWith(['live']);
  });

  it('deselects all when Deselect all is clicked', () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByText('Deselect all'));
    expect(mockSetVisibleTypes).toHaveBeenCalledWith([]);
  });
});
