/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ date: NonNullable<unknown> }} Date_Field_OutsideInputs */

const en_date_field_outside = /** @type {(inputs: Date_Field_OutsideInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.date} can’t be chosen here.`)
};

const de_date_field_outside = /** @type {(inputs: Date_Field_OutsideInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.date} ist hier nicht wählbar.`)
};

/**
* | output |
* | --- |
* | "{date} can’t be chosen here." |
*
* @param {Date_Field_OutsideInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_outside = /** @type {((inputs: Date_Field_OutsideInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_OutsideInputs, { locale?: "en" | "de" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_outside(inputs)
	return en_date_field_outside(inputs)
});