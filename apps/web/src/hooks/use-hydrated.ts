'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// The navbar can populate shared queries before a streamed page hydrates.
// Match the server's initial placeholders, then read the live cache normally.
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
