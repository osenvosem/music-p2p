import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HashRouter } from 'react-router-dom';
import { Header } from '../src/components/layout/Header';

vi.mock('../src/stores/searchStore', () => ({
  useSearchStore: () => ({
    clearSearch: vi.fn(),
  }),
}));

describe('Header', () => {
  it('should render the app title', () => {
    render(
      <HashRouter>
        <Header />
      </HashRouter>
    );

    expect(screen.getByText('Music P2P')).toBeTruthy();
  });
});
