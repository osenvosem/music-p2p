import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LoginPage } from '@/components/auth/LoginPage';

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ signIn: mocks.signIn }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ history: { push: vi.fn() } }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('LoginPage', () => {
  it('signs in with the entered username and password', async () => {
    mocks.signIn.mockResolvedValue(undefined);
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'demo' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'demo' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signIn' }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledWith('demo', 'demo'));
  });

  it('fills the demo credentials when the demo button is clicked', () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'auth.useDemo' }));
    expect((screen.getByLabelText('auth.username') as HTMLInputElement).value).toBe('demo');
    expect((screen.getByLabelText('auth.password') as HTMLInputElement).value).toBe('demo');
  });
});