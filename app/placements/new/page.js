'use client';

import useCurrencies from '@/app/hooks/use-currencies';
import { normalizeCurrencyCode } from '@/lib/currencies';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import LookupTypeaheadSelect from '@/app/components/lookup-typeahead-select';
import FormField from '@/app/components/form-field';
import CustomFieldsSection, { areRequiredCustomFieldsComplete } from '@/app/components/custom-fields-section';
import NewRecordGuide from '@/app/components/new-record-guide';
import PlacementCommissionSplitsSection from '@/app/components/placement-commission-splits-section';
import SaveActionButton from '@/app/components/save-action-button';
import { useToast } from '@/app/components/toast-provider';
import useUnsavedChangesGuard from '@/app/hooks/use-unsaved-changes-guard';
import { formatCurrencyInput, normalizeCurrencyInput, parseCurrencyInput } from '@/lib/currency-input';
import { validatePlacementCommissionSplits } from '@/lib/placement-commission';

const initialForm = {
	status: 'planned',
	placementType: 'temp',
	compensationType: 'hourly',
	currency: 'USD',
	hourlyRtBillRate: '',
	hourlyRtPayRate: '',
	hourlyOtBillRate: '',
	hourlyOtPayRate: '',
	dailyBillRate: '',
	dailyPayRate: '',
	yearlyCompensation: '',
	offeredOn: '',
	expectedJoinDate: '',
	endDate: '',
	withdrawnReason: '',
	notes: '',
	commissionSplits: [],
	candidateId: '',
	jobOrderId: '',
	customFields: {}
};

function withCompensationType(formValues, nextCompensationType) {
	if (nextCompensationType === 'hourly') {
		return {
			...formValues,
			compensationType: nextCompensationType,
			dailyBillRate: '',
			dailyPayRate: '',
			yearlyCompensation: ''
		};
	}

	if (nextCompensationType === 'daily') {
		return {
			...formValues,
			compensationType: nextCompensationType,
			hourlyRtBillRate: '',
			hourlyRtPayRate: '',
			hourlyOtBillRate: '',
			hourlyOtPayRate: '',
			yearlyCompensation: ''
		};
	}

	if (nextCompensationType === 'salary') {
		return {
			...formValues,
			compensationType: nextCompensationType,
			hourlyRtBillRate: '',
			hourlyRtPayRate: '',
			hourlyOtBillRate: '',
			hourlyOtPayRate: '',
			dailyBillRate: '',
			dailyPayRate: ''
		};
	}

	return {
		...formValues,
		compensationType: nextCompensationType
	};
}

function NewPlacementPageContent() {
	const router = useRouter();
	const searchParams = useSearchParams();
	const prefillCandidateId = searchParams.get('candidateId') || '';
	const prefillJobOrderId = searchParams.get('jobOrderId') || '';
	const { currencies, defaultCurrency, loaded: currenciesLoaded } = useCurrencies();
	const [form, setForm] = useState({
		...initialForm,
		candidateId: prefillCandidateId,
		jobOrderId: prefillJobOrderId
	});
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);
	const [customFieldDefinitions, setCustomFieldDefinitions] = useState([]);
	const [defaultsKey, setDefaultsKey] = useState('');
	const toast = useToast();
	const { isDirty, markAsClean } = useUnsavedChangesGuard(form);
	const currencyDefaultApplied = useRef(false);

	useEffect(() => {
		if (!currenciesLoaded || currencyDefaultApplied.current) return;
		currencyDefaultApplied.current = true;
		setForm((current) => {
			if (current.currency !== 'USD') return current;
			const next = { ...current, currency: defaultCurrency };
			if (!isDirty) markAsClean(next);
			return next;
		});
	}, [currenciesLoaded, defaultCurrency, isDirty, markAsClean]);


	const compensationTypeOptions = useMemo(() => {
		if (form.placementType === 'perm') {
			return [{ value: 'salary', label: 'Salary' }];
		}

		return [
			{ value: 'hourly', label: 'Hourly (Regular/OT)' },
			{ value: 'daily', label: 'Daily' },
			{ value: 'salary', label: 'Salary' }
		];
	}, [form.placementType]);

	const compensationComplete = useMemo(() => {
		if (form.compensationType === 'hourly') {
			return (
				(parseCurrencyInput(form.hourlyRtBillRate) ?? 0) > 0 &&
				(parseCurrencyInput(form.hourlyRtPayRate) ?? 0) > 0 &&
				(parseCurrencyInput(form.hourlyOtBillRate) ?? 0) > 0 &&
				(parseCurrencyInput(form.hourlyOtPayRate) ?? 0) > 0
			);
		}

		if (form.compensationType === 'daily') {
			return (
				(parseCurrencyInput(form.dailyBillRate) ?? 0) > 0 &&
				(parseCurrencyInput(form.dailyPayRate) ?? 0) > 0
			);
		}

		if (form.compensationType === 'salary') {
			return (parseCurrencyInput(form.yearlyCompensation) ?? 0) > 0;
		}

		return false;
	}, [
		form.compensationType,
		form.hourlyRtBillRate,
		form.hourlyRtPayRate,
		form.hourlyOtBillRate,
		form.hourlyOtPayRate,
		form.dailyBillRate,
		form.dailyPayRate,
		form.yearlyCompensation
	]);
	const customFieldsComplete = areRequiredCustomFieldsComplete(
		customFieldDefinitions,
		form.customFields
	);
	const commissionValidation = validatePlacementCommissionSplits(form.commissionSplits);

	useEffect(() => {
		if (form.placementType !== 'perm') return;
		if (form.compensationType === 'salary') return;
		setForm((current) => withCompensationType(current, 'salary'));
	}, [form.placementType, form.compensationType]);

	useEffect(() => {
		const candidateId = String(form.candidateId || '').trim();
		const jobOrderId = String(form.jobOrderId || '').trim();
		if (!candidateId || !jobOrderId) {
			setDefaultsKey('');
			return;
		}

		const nextKey = `${candidateId}:${jobOrderId}`;
		if (defaultsKey === nextKey) return;

		let active = true;
		async function loadCommissionDefaults() {
			try {
				const res = await fetch(
					`/api/placements/commission-defaults?candidateId=${encodeURIComponent(candidateId)}&jobOrderId=${encodeURIComponent(jobOrderId)}`
				);
				if (!res.ok) return;
				const data = await res.json().catch(() => ({}));
				if (!active || !Array.isArray(data?.commissionSplits)) return;
				setForm((current) => ({
					...current,
					commissionSplits: data.commissionSplits
				}));
				setDefaultsKey(nextKey);
			} catch {
				// Best-effort defaults only.
			}
		}

		loadCommissionDefaults();
		return () => {
			active = false;
		};
	}, [defaultsKey, form.candidateId, form.jobOrderId]);

	useEffect(() => {
		if (error) {
			toast.error(error);
		}
	}, [error, toast]);

	async function onSubmit(e) {
		e.preventDefault();
		setError('');
		if (!form.candidateId || !form.jobOrderId) {
			setError('Candidate and Job Order are required.');
			return;
		}
		if (!form.offeredOn || !form.expectedJoinDate) {
			setError('Offer date and start date are required.');
			return;
		}
		if (!customFieldsComplete) {
			setError('Complete all required custom fields before saving.');
			return;
		}
		if (!commissionValidation.valid) {
			setError('Recruiter and sales rep splits must each total 100%.');
			return;
		}
		setSaving(true);

		try {
			const payload = {
				...form,
				hourlyRtBillRate: normalizeCurrencyInput(form.hourlyRtBillRate),
				hourlyRtPayRate: normalizeCurrencyInput(form.hourlyRtPayRate),
				hourlyOtBillRate: normalizeCurrencyInput(form.hourlyOtBillRate),
				hourlyOtPayRate: normalizeCurrencyInput(form.hourlyOtPayRate),
				dailyBillRate: normalizeCurrencyInput(form.dailyBillRate),
				dailyPayRate: normalizeCurrencyInput(form.dailyPayRate),
				yearlyCompensation: normalizeCurrencyInput(form.yearlyCompensation)
			};

			const res = await fetch('/api/placements', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			const data = await res.json().catch(() => ({}));

			if (!res.ok) {
				const errors = data.errors?.fieldErrors || {};
				const firstError = Object.values(errors).flat().find(Boolean);
				setError(firstError || data.error || 'Failed to create placement.');
				return;
			}

			router.push(`/placements/${data.id}`);
		} finally {
			setSaving(false);
		}
	}

	return (
		<section className="module-page">
			<header className="module-header">
				<div>
					<Link href="/placements" className="module-back-link" aria-label="Back to List">&larr; Back</Link>
					<h2>New Placement</h2>
					<p>Create placement records for candidate and job order pairings.</p>
				</div>
			</header>

			<div className="new-record-layout">
			<form onSubmit={onSubmit} className="stack-panels">
			<article className="panel panel-narrow">
				<h3>Create Placement</h3>
				<div className="new-placement-panel-body">
					<FormField label="Status">
						<select
							value={form.status}
							onChange={(e) => setForm((current) => ({ ...current, status: e.target.value }))}
						>
							<option value="planned">Planned</option>
							<option value="made">Made</option>
							<option value="revised">Revised</option>
							<option value="accepted">Accepted</option>
							<option value="declined">Declined</option>
							<option value="withdrawn">Withdrawn</option>
						</select>
					</FormField>
					<div className="form-grid-2">
						<FormField label="Candidate" required>
							<LookupTypeaheadSelect
								entity="candidates"
								lookupParams={{}}
								value={form.candidateId}
								onChange={(nextValue) => setForm((current) => ({ ...current, candidateId: nextValue }))}
								placeholder="Search candidate"
								label="Candidate"
								emptyLabel="No matching candidates."
							/>
						</FormField>
						<FormField label="Job Order" required>
							<LookupTypeaheadSelect
								entity="job-orders"
								lookupParams={{}}
								value={form.jobOrderId}
								onChange={(nextValue) => setForm((current) => ({ ...current, jobOrderId: nextValue }))}
								placeholder="Search job order"
								label="Job Order"
								emptyLabel="No matching job orders."
							/>
						</FormField>
					</div>
					<div className="form-grid-3">
						<FormField label="Placement Type">
							<select
								value={form.placementType}
								onChange={(e) =>
									setForm((current) =>
										withCompensationType(
											{
												...current,
												placementType: e.target.value
											},
											e.target.value === 'perm' ? 'salary' : current.compensationType
										)
									)
								}
							>
								<option value="temp">Temporary</option>
								<option value="perm">Permanent</option>
							</select>
						</FormField>
						<FormField label="Compensation Type">
							<select
								value={form.compensationType}
								onChange={(e) => setForm((current) => withCompensationType(current, e.target.value))}
								disabled={form.placementType === 'perm'}
							>
								{compensationTypeOptions.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</select>
						</FormField>
						<FormField label="Currency">
							<select
								value={form.currency}
								onChange={(e) => {
									const currency = e.target.value;
									setForm((current) => ({ ...current, currency, ...Object.fromEntries(
										['hourlyRtBillRate', 'hourlyRtPayRate', 'hourlyOtBillRate', 'hourlyOtPayRate', 'dailyBillRate', 'dailyPayRate', 'yearlyCompensation']
											.map((field) => [field, formatCurrencyInput(current[field], currency)])
									) }));
								}}
							>
								{[...new Set([...currencies, form.currency])].map((code) => <option key={code} value={code}>{code}</option>)}
							</select>
						</FormField>
					</div>
					<div className="form-grid-4">
						{form.compensationType === 'hourly' ? (
							<>
								<FormField label="RT Pay Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.hourlyRtPayRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												hourlyRtPayRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
								<FormField label="RT Bill Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.hourlyRtBillRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												hourlyRtBillRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
								<FormField label="OT Pay Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.hourlyOtPayRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												hourlyOtPayRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
								<FormField label="OT Bill Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.hourlyOtBillRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												hourlyOtBillRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
							</>
						) : null}
						{form.compensationType === 'daily' ? (
							<>
								<FormField label="Daily Pay Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.dailyPayRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												dailyPayRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
								<FormField label="Daily Bill Rate" required>
									<input
										type="text"
										inputMode="decimal"
										value={form.dailyBillRate}
										onChange={(e) =>
											setForm((current) => ({
												...current,
												dailyBillRate: formatCurrencyInput(e.target.value, form.currency)
											}))
										}
									/>
								</FormField>
							</>
						) : null}
						{form.compensationType === 'salary' ? (
							<FormField label="Yearly Compensation" required>
								<input
									type="text"
									inputMode="decimal"
									value={form.yearlyCompensation}
									onChange={(e) =>
										setForm((current) => ({
											...current,
											yearlyCompensation: formatCurrencyInput(e.target.value, form.currency)
										}))
									}
								/>
							</FormField>
						) : null}
					</div>
					<div className="form-grid-3">
						<FormField label="Offered On" required>
							<input
								type="date"
								value={form.offeredOn}
								onChange={(e) => setForm((current) => ({ ...current, offeredOn: e.target.value }))}
							/>
						</FormField>
						<FormField label="Start Date" required>
							<input
								type="date"
								value={form.expectedJoinDate}
								onChange={(e) => setForm((current) => ({ ...current, expectedJoinDate: e.target.value }))}
							/>
						</FormField>
						<FormField label="End Date">
							<input
								type="date"
								value={form.endDate}
								onChange={(e) => setForm((current) => ({ ...current, endDate: e.target.value }))}
							/>
						</FormField>
					</div>
					<FormField label="Withdrawn Reason">
						<input
							value={form.withdrawnReason}
							onChange={(e) => setForm((current) => ({ ...current, withdrawnReason: e.target.value }))}
						/>
					</FormField>
					<FormField label="Notes">
						<textarea
							placeholder="Placement notes"
							value={form.notes}
							onChange={(e) => setForm((current) => ({ ...current, notes: e.target.value }))}
						/>
					</FormField>
					<CustomFieldsSection
						moduleKey="placements"
						values={form.customFields}
						onChange={(nextCustomFields) =>
							setForm((current) => ({
								...current,
								customFields: nextCustomFields
							}))
						}
						onDefinitionsChange={setCustomFieldDefinitions}
					/>
				</div>
			</article>
			<article className="panel panel-narrow">
				<h3>Commission Splits</h3>
				<div className="new-placement-panel-body">
					<p className="panel-subtext">
						Track recruiter and sales rep splits. Each role must total 100% across its own rows.
					</p>
					<PlacementCommissionSplitsSection
						splits={form.commissionSplits}
						onChange={(nextSplits) =>
							setForm((current) => ({
								...current,
								commissionSplits: nextSplits
							}))
						}
						disabled={saving}
					/>
					<SaveActionButton
						saving={saving}
						disabled={
							saving ||
							!form.candidateId ||
							!form.jobOrderId ||
							!form.offeredOn ||
							!form.expectedJoinDate ||
							!commissionValidation.valid ||
							!compensationComplete ||
							!customFieldsComplete
						}
						label="Save Placement"
						savingLabel="Saving Placement..."
					/>
				</div>
				</article>
				</form>
			<NewRecordGuide
				title="Placement Setup"
				intro="Placements are high-impact records. Compensation, dates, and status changes flow into reporting and downstream lock behavior."
				checklist={[
					'Use the correct candidate and job order pairing before you save.',
					'Offered On and Start Date should reflect the real commercial timeline.',
					'Compensation values should be complete for the selected placement and compensation type.'
				]}
				outcomes={[
					'The placement detail becomes the source of truth for acceptance, revisions, and reporting.',
					'Related submissions and job-order reporting use this record immediately after save.'
				]}
				tips={[
					'Do not overuse placement creation for tentative deals; wait until the commercial process is real.',
					'Get compensation structure right now because later cleanup is expensive and noisy in reports.'
				]}
			/>
			</div>
		</section>
	);
}

export default function NewPlacementPage() {
	return (
		<Suspense
			fallback={
				<section className="module-page">
					<p>Loading placement setup...</p>
				</section>
			}
		>
			<NewPlacementPageContent />
		</Suspense>
	);
}
