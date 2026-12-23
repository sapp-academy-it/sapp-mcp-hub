// The script the hub puts in the page's <head>, before the page's own scripts (see src/page-action.ts).
import { installShim, type ShimWindow } from './shim';

installShim(window as unknown as ShimWindow);
