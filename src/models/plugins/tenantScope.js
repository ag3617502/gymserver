import mongoose from 'mongoose';

/**
 * Multi-tenant safety net.
 *
 * Adds a required, indexed `tenantId` to the schema and refuses to run any
 * query or aggregation that is not filtered by tenantId. A forgotten filter
 * therefore fails loudly instead of leaking another gym's data.
 */
const QUERY_HOOKS = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
];

export function tenantScope(schema) {
  schema.add({
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true,
      immutable: true,
    },
  });

  schema.pre(QUERY_HOOKS, function enforceTenant() {
    if (this.getOptions().skipTenantCheck) return;
    const filter = this.getFilter();
    if (!filter || !filter.tenantId) {
      throw new Error(`Tenant isolation: ${this.model.modelName}.${this.op} called without tenantId`);
    }
  });

  schema.pre('aggregate', function enforceTenantAgg() {
    if (this.options?.skipTenantCheck) return;
    const first = this.pipeline()[0];
    if (!first?.$match?.tenantId) {
      throw new Error(`Tenant isolation: aggregate on ${this._model.modelName} must start with $match on tenantId`);
    }
  });
}
