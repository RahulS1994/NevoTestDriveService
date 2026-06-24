import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, describe, it, expect, afterEach } from 'vitest';
import { TestDriveWidget } from '../src/TestDriveWidget/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MOCK_SLOTS = [
  { time: '09:00', available: true },
  { time: '09:15', available: false },
  { time: '09:30', available: true },
];

// Use today's UTC date so BOOK_ANOTHER re-fetches the same date that was clicked
const todayUtc = new Date();
const TODAY_STR = [
  todayUtc.getUTCFullYear(),
  String(todayUtc.getUTCMonth() + 1).padStart(2, '0'),
  String(todayUtc.getUTCDate()).padStart(2, '0'),
].join('-');

const MOCK_RESERVATION = {
  id: 'res-001',
  vehicleId: 'vehicle-001',
  startTime: `${TODAY_STR}T09:00:00.000Z`,
  endTime: `${TODAY_STR}T09:45:00.000Z`,
  customerName: 'Test User',
  customerEmail: 'test@example.com',
  customerPhone: '+353000000000',
  idempotencyKey: 'test-key',
  createdAt: `${TODAY_STR}T00:00:00.000Z`,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function availabilityResponse() {
  return jsonResponse({ date: '2026-07-08', slots: MOCK_SLOTS });
}

function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  const mock = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(handler(_url)));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Test 1: widget independence
// ---------------------------------------------------------------------------

describe('widget independence', () => {
  it('selecting a date in widget 1 does not affect widget 2', async () => {
    const user = userEvent.setup();
    // fetch never resolves — keeps widget 1 in FETCHING_AVAILABILITY indefinitely
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));

    const { container } = render(
      <>
        <TestDriveWidget vehicleType="tesla_model3" location="dublin" />
        <TestDriveWidget vehicleType="tesla_model3" location="dublin" />
      </>,
    );

    const strips = container.querySelectorAll('[data-testid="date-strip"]');
    expect(strips).toHaveLength(2);

    // Click the first date button inside widget 1's DateStrip only
    const firstStripButtons = within(strips[0] as HTMLElement).getAllByRole('button');
    await user.click(firstStripButtons[0]);

    // Widget 1 should now show a skeleton (FETCHING_AVAILABILITY)
    await waitFor(() => {
      expect(container.querySelectorAll('[data-testid="slot-grid-skeleton"]')).toHaveLength(1);
    });

    // Widget 2 should still be in SELECTING_DATE — no skeleton visible within it
    const widget2 = strips[1].closest('div') as HTMLElement;
    expect(within(widget2).queryByTestId('slot-grid-skeleton')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Test 2: loading state
// ---------------------------------------------------------------------------

describe('loading state', () => {
  it('shows slot grid skeleton while fetching and keeps DateStrip visible', async () => {
    const user = userEvent.setup();
    // fetch never resolves — stay in FETCHING_AVAILABILITY
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));

    render(<TestDriveWidget vehicleType="tesla_model3" location="dublin" />);

    const dateStrip = screen.getByTestId('date-strip');
    expect(dateStrip).toBeInTheDocument();

    // No skeleton yet
    expect(screen.queryByTestId('slot-grid-skeleton')).not.toBeInTheDocument();

    // Click first date
    const dateButtons = within(dateStrip).getAllByRole('button');
    await user.click(dateButtons[0]);

    // Skeleton appears
    expect(screen.getByTestId('slot-grid-skeleton')).toBeInTheDocument();

    // DateStrip still visible
    expect(screen.getByTestId('date-strip')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Test 3: 422 NO_AVAILABILITY shows correct error message
// ---------------------------------------------------------------------------

describe('error state', () => {
  it('422 from /api/reservations shows NO_AVAILABILITY message and transitions to SLOT_TAKEN', async () => {
    const user = userEvent.setup();

    // First call: availability succeeds. Second call (re-fetch after 422): also succeeds.
    // Third call: /api/reservations returns 422.
    const fetchMock = mockFetch((url) => {
      if (url.includes('/api/availability')) return availabilityResponse();
      if (url.includes('/api/reservations')) {
        return jsonResponse(
          { error: { code: 'NO_AVAILABILITY', message: 'No vehicles available', requestId: 'r1' } },
          422,
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<TestDriveWidget vehicleType="tesla_model3" location="dublin" />);

    // Step 1: click a date
    const dateStrip = screen.getByTestId('date-strip');
    await user.click(within(dateStrip).getAllByRole('button')[0]);

    // Wait for slots to render
    await waitFor(() => expect(screen.queryByTestId('slot-grid-skeleton')).not.toBeInTheDocument());

    // Step 2: click an available slot (09:00)
    // In jsdom, toLocaleTimeString with UTC date returns in local format — use testid
    const slotBtn = screen.getByTestId('slot-btn-09:00');
    await user.click(slotBtn);

    // Step 3: fill the form
    await user.type(screen.getByLabelText(/full name/i), 'Test User');
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/phone/i), '+353000000000');

    // Step 4: submit
    await user.click(screen.getByRole('button', { name: /confirm booking/i }));

    // After 422 + re-fetch: should show "That slot was just taken" banner (SLOT_TAKEN)
    await waitFor(() => {
      expect(screen.getByText(/that slot was just taken/i)).toBeInTheDocument();
    });

    // The availability endpoint should have been called twice (initial + re-fetch after 422)
    const availabilityCalls = fetchMock.mock.calls.filter(([url]) =>
      (url as string).includes('/api/availability'),
    );
    expect(availabilityCalls.length).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Test 4: success re-fetch
// ---------------------------------------------------------------------------

describe('availability re-fetch on success', () => {
  it('calls /api/availability again for the same date when "Book another" is clicked', async () => {
    const user = userEvent.setup();

    const fetchMock = mockFetch((url) => {
      if (url.includes('/api/availability')) return availabilityResponse();
      if (url.includes('/api/reservations'))
        return jsonResponse({ reservation: MOCK_RESERVATION }, 201);
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(<TestDriveWidget vehicleType="tesla_model3" location="dublin" />);

    // Click a date
    const dateStrip = screen.getByTestId('date-strip');
    await user.click(within(dateStrip).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.queryByTestId('slot-grid-skeleton')).not.toBeInTheDocument());

    // Click available slot
    await user.click(screen.getByTestId('slot-btn-09:00'));

    // Fill form
    await user.type(screen.getByLabelText(/full name/i), 'Test User');
    await user.type(screen.getByLabelText(/email/i), 'test@example.com');
    await user.type(screen.getByLabelText(/phone/i), '+353000000000');

    // Submit
    await user.click(screen.getByRole('button', { name: /confirm booking/i }));

    // Wait for success card
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /book another/i })).toBeInTheDocument();
    });

    // Record how many times availability was called so far (should be 1)
    const availabilityCallsBefore = fetchMock.mock.calls.filter(([url]) =>
      (url as string).includes('/api/availability'),
    ).length;
    expect(availabilityCallsBefore).toBe(1);

    // Click "Book another"
    await user.click(screen.getByRole('button', { name: /book another/i }));

    // Availability should be fetched again
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(([url]) =>
        (url as string).includes('/api/availability'),
      );
      expect(calls.length).toBe(2);
    });

    // Both calls use the same date (parse from GET query string)
    const availabilityCalls = fetchMock.mock.calls.filter(([url]) =>
      (url as string).includes('/api/availability'),
    );
    const url0 = new URL(availabilityCalls[0][0] as string, 'http://localhost');
    const url1 = new URL(availabilityCalls[1][0] as string, 'http://localhost');
    expect(url0.searchParams.get('startDateTime')?.slice(0, 10)).toBe(
      url1.searchParams.get('startDateTime')?.slice(0, 10),
    );
  });
});
