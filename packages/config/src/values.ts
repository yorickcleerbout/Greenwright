// Small schema building blocks shared by the host and repo config schemas.
import { z } from "zod";

/** A whole, positive number, e.g. a token budget or a number of minutes. */
export const positiveInteger = z.number().int().positive();

/** A positive amount that may have decimals, e.g. a cost in US dollars. */
export const positiveAmount = z.number().positive();
