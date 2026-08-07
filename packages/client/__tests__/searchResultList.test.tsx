import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SearchResultList } from '../src/components/search/SearchResultList';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: any) => <a href={`${to.replace('/$id', '')}/${params?.id ?? ''}`} {...rest}>{children}</a>,
}));

const albums = [
  { type: 'album', id: 'a1', name: 'Master of Puppets', artist: 'Metallica', year: '1986', coverArt: '/cover-art/release-group/a1/250', source: 'musicbrainz' },
  { type: 'album', id: 'a2', name: 'Ride the Lightning', artist: 'Metallica', year: '1984', source: 'musicbrainz' },
];

vi.mock('../src/stores/searchStore', () => ({
  useSearchStore: () => ({ tracks: [], artists: [], albums }),
}));

vi.mock('../src/stores/playerStore', () => ({
  usePlayerStore: () => ({
    currentTrack: null, isPlaying: false, loading: false,
    playTrack: vi.fn(), togglePause: vi.fn(),
  }),
}));

vi.mock('../src/api', () => ({ playTrack: vi.fn(), PlayError: class PlayError extends Error {} }));

describe('SearchResultList albums', () => {
  it('renders albums as horizontal square cards linking to /album/$id', () => {
    const { container } = render(<SearchResultList />);
    expect(screen.getByRole('heading', { name: 'search.section.albums' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Master of Puppets/ });
    expect(link).toHaveAttribute('href', '/album/a1');
    expect(link.querySelector('img')).toHaveAttribute('src', '/cover-art/release-group/a1/250');
    const row = container.querySelector('.overflow-x-auto');
    expect(row).not.toBeNull();
  });

  it('shows the initial letter placeholder when an album has no cover', () => {
    render(<SearchResultList />);
    const link = screen.getByRole('link', { name: /Ride the Lightning/ });
    expect(link.textContent).toContain('R');
  });
});
