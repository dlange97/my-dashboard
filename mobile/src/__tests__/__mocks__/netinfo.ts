// Controllable NetInfo: tests call __setState() to simulate going offline / online.
type State = { isConnected: boolean | null; isInternetReachable: boolean | null; type: string };
type Listener = (state: State) => void;

let current: State = { isConnected: true, isInternetReachable: true, type: "wifi" };
const listeners = new Set<Listener>();

const NetInfo = {
  addEventListener: jest.fn((listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }),
  fetch: jest.fn(() => Promise.resolve(current)),
};

export function __setState(next: Partial<State>): void {
  current = { ...current, ...next };
  for (const l of [...listeners]) l(current);
}

export function __reset(): void {
  current = { isConnected: true, isInternetReachable: true, type: "wifi" };
  listeners.clear();
}

export default NetInfo;
