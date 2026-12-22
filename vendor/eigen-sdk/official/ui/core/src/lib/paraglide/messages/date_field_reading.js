/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_ReadingInputs */

const en_date_field_reading = /** @type {(inputs: Date_Field_ReadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reading…`)
};

const de_date_field_reading = /** @type {(inputs: Date_Field_ReadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Liest…`)
};

/**
* | output |
* | --- |
* | "Reading…" |
*
* @param {Date_Field_ReadingInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_reading = /** @type {((inputs?: Date_Field_ReadingInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_ReadingInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_reading(inputs)
	return en_date_field_reading(inputs)
});