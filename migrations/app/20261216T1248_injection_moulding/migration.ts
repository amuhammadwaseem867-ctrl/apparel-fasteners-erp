#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/5ababcdcc5b7e1ec46d27c32405512b310fd1f95bd4d217c2335d48b01b5c25c/contract';
import startContract from '../../snapshots/5ababcdcc5b7e1ec46d27c32405512b310fd1f95bd4d217c2335d48b01b5c25c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8781662b63735e667b96f022fd06c1dec53535a404235fa10ee7bc3b5306c58d/contract';
import endContract from '../../snapshots/8781662b63735e667b96f022fd06c1dec53535a404235fa10ee7bc3b5306c58d/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'erp_moulding_items',
        columns: [
          col('category', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('code', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('color', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('image', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', {
            notNull: true,
            default: lit('PRODUCT'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('minimumStock', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('onHand', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('size', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('ACTIVE'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('unit', 'text', {
            notNull: true,
            default: lit('Pcs'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('unitPrice', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'erp_moulding_items_kind_4defe4d0',
            `"kind" IN ('PRODUCT', 'RAW_MATERIAL')`,
          ),
          checkExpression(
            'erp_moulding_items_nonnegative_7b379d26',
            '"onHand" >= 0 AND "minimumStock" >= 0 AND "unitPrice" >= 0',
          ),
          checkExpression(
            'erp_moulding_items_status_ee520df2',
            `"status" IN ('ACTIVE', 'INACTIVE')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        columns: [
          col('color', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('itemId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('lineNo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('lineTotal', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('orderId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('productName', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('size', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('unit', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('unitPrice', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'erp_moulding_order_lines_amounts_a5119465',
            '"quantity" > 0 AND "unitPrice" >= 0 AND "lineTotal" >= 0',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'erp_moulding_orders',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('createdBy', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('customerId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('customerPo', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deliveryDate', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('invoiceType', 'text', {
            notNull: true,
            default: lit('SALES_TAX'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('notes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('orderDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('orderNumber', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('paymentTermsDays', 'int4', {
            notNull: true,
            default: lit(30),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('stage', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('DRAFT'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('subtotal', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('taxTotal', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('totalAmount', 'numeric', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/numeric@1' },
          }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'erp_moulding_orders_invoice_type_d58cf5dc',
            `"invoiceType" IN ('SALES_TAX', 'NON_TAX')`,
          ),
          checkExpression(
            'erp_moulding_orders_status_a9d20945',
            `"status" IN ('DRAFT', 'CONFIRMED', 'CANCELLED')`,
          ),
          checkExpression(
            'erp_moulding_orders_terms_301004b8',
            '"paymentTermsDays" BETWEEN 0 AND 365',
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'erp_moulding_stock_movements',
        columns: [
          col('balanceAfter', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('createdBy', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('itemId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('movementType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('note', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('reference', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'erp_moulding_stock_movements_quantity_1a7da582',
            '"quantity" <> 0 AND "balanceAfter" >= 0',
          ),
          checkExpression(
            'erp_moulding_stock_movements_type_e47d540b',
            `"movementType" IN ('RECEIPT', 'ISSUE', 'ADJUSTMENT')`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'erp_moulding_items',
        constraint: 'erp_moulding_items_code_key',
        columns: ['code'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        constraint: 'erp_moulding_order_lines_orderId_lineNo_key',
        columns: ['orderId', 'lineNo'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'erp_moulding_orders',
        constraint: 'erp_moulding_orders_orderNumber_key',
        columns: ['orderNumber'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_items',
        index: 'erp_moulding_items_kind_category_idx_b362cb2c',
        columns: ['kind', 'category'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_items',
        index: 'erp_moulding_items_name_idx_ce87e6ba',
        columns: ['name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        index: 'erp_moulding_order_lines_itemId_idx_41357140',
        columns: ['itemId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        index: 'erp_moulding_order_lines_orderId_idx_d284871b',
        columns: ['orderId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_orders',
        index: 'erp_moulding_orders_customerId_idx_b2a8a46c',
        columns: ['customerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_orders',
        index: 'erp_moulding_orders_orderDate_idx_a1a011d5',
        columns: ['orderDate'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_orders',
        index: 'erp_moulding_orders_status_idx_e98638ab',
        columns: ['status'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_stock_movements',
        index: 'erp_moulding_stock_movements_itemId_createdAt_idx_d577e708',
        columns: ['itemId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_moulding_stock_movements',
        index: 'erp_moulding_stock_movements_itemId_idx_41357140',
        columns: ['itemId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        foreignKey: {
          name: 'erp_moulding_order_lines_orderId_fkey',
          columns: ['orderId'],
          references: { schema: 'public', table: 'erp_moulding_orders', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_moulding_order_lines',
        foreignKey: {
          name: 'erp_moulding_order_lines_itemId_fkey',
          columns: ['itemId'],
          references: { schema: 'public', table: 'erp_moulding_items', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_moulding_orders',
        foreignKey: {
          name: 'erp_moulding_orders_customerId_fkey',
          columns: ['customerId'],
          references: { schema: 'public', table: 'erp_customers', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_moulding_stock_movements',
        foreignKey: {
          name: 'erp_moulding_stock_movements_itemId_fkey',
          columns: ['itemId'],
          references: { schema: 'public', table: 'erp_moulding_items', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
