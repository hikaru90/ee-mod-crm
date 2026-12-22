/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_PickInputs */

const en_date_field_pick = /** @type {(inputs: Date_Field_PickInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pick a date`)
};

const de_date_field_pick = /** @type {(inputs: Date_Field_PickInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Datum wählen`)
};

/**
* | output |
* | --- |
* | "Pick a date" |
*
* @param {Date_Field_PickInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_pick = /** @type {((inputs?: Date_Field_PickInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_PickInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_pick(inputs)
	return en_date_field_pick(inputs)
});