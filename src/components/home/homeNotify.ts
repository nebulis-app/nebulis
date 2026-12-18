import { createContext } from 'react';

/** Lets a widget say what it just did, through the Home page's toast. */
export const HomeNotifyContext = createContext<(message: string, undo?: () => void) => void>(() => {});
