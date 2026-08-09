import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RegisterPage } from '@/components/auth/RegisterPage';

const mocks = vi.hoisted(() => ({ register: vi.fn() }));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ register: mocks.register }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ history: { push: vi.fn() } }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('RegisterPage', () => {
  it('registers with username, email and matching passwords', async () => {
    mocks.register.mockResolvedValue(undefined);
    render(<RegisterPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('auth.emailOptional'), { target: { value: 'n@example.com' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret123' } });
    fireEvent.change(screen.getByLabelText('auth.confirmPassword'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signUp' }));
    await waitFor(() => expect(mocks.register).toHaveBeenCalledWith('newbie', 'secret123', 'n@example.com'));
  });

  it('blocks submission when passwords do not match', async () => {
    render(<RegisterPage />);
    fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret123' } });
    fireEvent.change(screen.getByLabelText('auth.confirmPassword'), { target: { value: 'different' } });
    fireEvent.click(screen.getByRole('button', { name: 'auth.signUp' }));
    await waitFor(() => expect(mocks.register).not.toHaveBeenCalled());
  });
});