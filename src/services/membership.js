import { DAY_MS } from '../utils/dates.js';
import { EXPIRY_BANDS } from './defaults.js';

/**
 * Aggregation stages (to run on the Member collection) that attach each
 * member's *current* subscription — the non-cancelled one with the latest
 * end date — plus lifetime totals, days left and status.
 *
 * Adds: current, daysLeft, membershipStatus ('active' | 'expired' | 'none'),
 *       band ('red' | 'orange' | 'yellow' | 'green' | null),
 *       totals { purchases, totalBilled, totalPaid, totalDue }
 */
export function withCurrentSubscription(tenantId, today) {
  return [
    {
      $lookup: {
        from: 'subscriptions',
        let: { mid: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$memberId', '$$mid'] }, { $eq: ['$tenantId', tenantId] }] } } },
          { $match: { isCancelled: false } },
          { $sort: { endDate: -1 } },
          {
            $group: {
              _id: null,
              current: { $first: '$$ROOT' },
              purchases: { $sum: 1 },
              totalBilled: { $sum: '$finalAmount' },
              totalPaid: { $sum: '$amountPaid' },
            },
          },
        ],
        as: 'subAgg',
      },
    },
    { $set: { subAgg: { $first: '$subAgg' } } },
    {
      $set: {
        current: {
          $cond: [
            { $ifNull: ['$subAgg.current', false] },
            {
              _id: '$subAgg.current._id',
              planId: '$subAgg.current.planId',
              planName: '$subAgg.current.planName',
              startDate: '$subAgg.current.startDate',
              endDate: '$subAgg.current.endDate',
              finalAmount: '$subAgg.current.finalAmount',
              amountPaid: '$subAgg.current.amountPaid',
              feeStatus: '$subAgg.current.feeStatus',
              dueAmount: { $subtract: ['$subAgg.current.finalAmount', '$subAgg.current.amountPaid'] },
            },
            null,
          ],
        },
        totals: {
          purchases: { $ifNull: ['$subAgg.purchases', 0] },
          totalBilled: { $ifNull: ['$subAgg.totalBilled', 0] },
          totalPaid: { $ifNull: ['$subAgg.totalPaid', 0] },
          totalDue: { $subtract: [{ $ifNull: ['$subAgg.totalBilled', 0] }, { $ifNull: ['$subAgg.totalPaid', 0] }] },
        },
        daysLeft: {
          $cond: [
            { $ifNull: ['$subAgg.current', false] },
            { $round: [{ $divide: [{ $subtract: ['$subAgg.current.endDate', today] }, DAY_MS] }, 0] },
            null,
          ],
        },
      },
    },
    {
      $set: {
        membershipStatus: {
          $switch: {
            branches: [
              { case: { $eq: ['$daysLeft', null] }, then: 'none' },
              { case: { $lt: ['$daysLeft', 0] }, then: 'expired' },
            ],
            default: 'active',
          },
        },
        band: {
          $switch: {
            branches: [
              { case: { $eq: ['$daysLeft', null] }, then: null },
              { case: { $lte: ['$daysLeft', EXPIRY_BANDS.red.max] }, then: 'red' },
              { case: { $lte: ['$daysLeft', EXPIRY_BANDS.orange.max] }, then: 'orange' },
              { case: { $lte: ['$daysLeft', EXPIRY_BANDS.yellow.max] }, then: 'yellow' },
            ],
            default: 'green',
          },
        },
      },
    },
    { $unset: 'subAgg' },
  ];
}
