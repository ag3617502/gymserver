/** Starter packages created for every new gym. Owners can edit or remove them. */
export const DEFAULT_PLANS = [
  { name: 'Monthly', durationMonths: 1, price: 1500, color: '#c6ff00', features: ['Gym floor access', 'Locker'] },
  { name: 'Quarterly', durationMonths: 3, price: 4000, color: '#00e5ff', features: ['Gym floor access', 'Locker', '1 diet consult'] },
  { name: 'Half Yearly', durationMonths: 6, price: 7000, color: '#ff9100', features: ['Gym floor access', 'Locker', 'Diet plan'] },
  { name: 'Yearly', durationMonths: 12, price: 12000, color: '#ff1744', features: ['All access', 'Diet plan', '2 PT sessions'] },
];

/** Colour bands for the fee notification centre (days left until expiry). */
export const EXPIRY_BANDS = {
  red: { max: 0, label: 'Expired / ends today' },
  orange: { min: 1, max: 2, label: 'Ends in 1–2 days' },
  yellow: { min: 3, max: 5, label: 'Ends in 3–5 days' },
};

export function bandFor(daysLeft) {
  if (daysLeft <= EXPIRY_BANDS.red.max) return 'red';
  if (daysLeft <= EXPIRY_BANDS.orange.max) return 'orange';
  if (daysLeft <= EXPIRY_BANDS.yellow.max) return 'yellow';
  return 'green';
}
