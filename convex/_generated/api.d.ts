/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as anime from "../anime.js";
import type * as catalog from "../catalog.js";
import type * as catalogActions from "../catalogActions.js";
import type * as crons from "../crons.js";
import type * as downloads from "../downloads.js";
import type * as lib_downloads from "../lib/downloads.js";
import type * as lib_jsState from "../lib/jsState.js";
import type * as lib_miruro from "../lib/miruro.js";
import type * as lib_normalize from "../lib/normalize.js";
import type * as lib_tmdb from "../lib/tmdb.js";
import type * as probe from "../probe.js";
import type * as watchParty from "../watchParty.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  anime: typeof anime;
  catalog: typeof catalog;
  catalogActions: typeof catalogActions;
  crons: typeof crons;
  downloads: typeof downloads;
  "lib/downloads": typeof lib_downloads;
  "lib/jsState": typeof lib_jsState;
  "lib/miruro": typeof lib_miruro;
  "lib/normalize": typeof lib_normalize;
  "lib/tmdb": typeof lib_tmdb;
  probe: typeof probe;
  watchParty: typeof watchParty;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
