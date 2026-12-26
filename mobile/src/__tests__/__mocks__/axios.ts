// Minimal axios mock for Jest – prevents the fetch adapter from loading
// (expo/virtual/streams.js has an incomplete ReadableStream that crashes on import)

class AxiosError extends Error {
  isAxiosError = true;
  response: unknown;
  config: unknown;
  constructor(message?: string) {
    super(message);
    this.name = "AxiosError";
  }
}

function isAxiosError(val: unknown): val is AxiosError {
  return val instanceof AxiosError;
}

function createInstance() {
  return {
    defaults: { headers: {} as Record<string, unknown> },
    request: jest.fn(),
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    interceptors: {
      request: { use: jest.fn() },
      response: { use: jest.fn() },
    },
  };
}

const axiosMock = {
  create: jest.fn((config?: Record<string, unknown>) => {
    const instance = createInstance();
    instance.defaults = { ...(config ?? {}), headers: {} };
    Object.assign(instance.defaults.headers, (config?.headers as object) ?? {});
    return instance;
  }),
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  AxiosError,
  isAxiosError,
  default: undefined as unknown,
};
axiosMock.default = axiosMock;

module.exports = axiosMock;
module.exports.AxiosError = AxiosError;
module.exports.default = axiosMock;
