#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/26a7c6100a16079e7f537bb005d83d103039f62d95ba42985b29393818e9f004/contract';
import endContract from '../../snapshots/26a7c6100a16079e7f537bb005d83d103039f62d95ba42985b29393818e9f004/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8781662b63735e667b96f022fd06c1dec53535a404235fa10ee7bc3b5306c58d/contract';
import startContract from '../../snapshots/8781662b63735e667b96f022fd06c1dec53535a404235fa10ee7bc3b5306c58d/contract.json' with { type: 'json' };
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
        table: 'erp_invoice_archive',
        columns: [
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('createdBy', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('currency', 'text', {
            notNull: true,
            default: lit('PKR'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('customerAddress', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerContact', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('customerName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerNtn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerPhone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerPo', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('customerStrn', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('documentDate', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('notes', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('number', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sourceFile', 'text', { codecRef: { codecId: 'pg/text@1' } }),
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
          checkExpression('erp_invoice_archive_currency_194e0c82', `"currency" IN ('PKR', 'USD')`),
          checkExpression(
            'erp_invoice_archive_kind_27ea3b07',
            `"kind" IN ('SALES_TAX', 'NON_TAX', 'PROFORMA', 'ORDER_SHEET')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'erp_invoice_archive_lines',
        columns: [
          col('amount', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('archiveId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('description', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('finish', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('lineNo', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('po', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'numeric', { notNull: true, codecRef: { codecId: 'pg/numeric@1' } }),
          col('rate', 'numeric', { codecRef: { codecId: 'pg/numeric@1' } }),
          col('size', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('tapeColor', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('unit', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'erp_invoice_archive',
        constraint: 'erp_invoice_archive_number_key',
        columns: ['number'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'erp_invoice_archive_lines',
        constraint: 'erp_invoice_archive_lines_archiveId_lineNo_key',
        columns: ['archiveId', 'lineNo'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_invoice_archive',
        index: 'erp_invoice_archive_customerId_idx_b2a8a46c',
        columns: ['customerId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_invoice_archive',
        index: 'erp_invoice_archive_documentDate_idx_10f15229',
        columns: ['documentDate'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_invoice_archive',
        index: 'erp_invoice_archive_kind_idx_c9ca668f',
        columns: ['kind'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'erp_invoice_archive_lines',
        index: 'erp_invoice_archive_lines_archiveId_idx_334e2044',
        columns: ['archiveId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_invoice_archive',
        foreignKey: {
          name: 'erp_invoice_archive_customerId_fkey',
          columns: ['customerId'],
          references: { schema: 'public', table: 'erp_customers', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'erp_invoice_archive_lines',
        foreignKey: {
          name: 'erp_invoice_archive_lines_archiveId_fkey',
          columns: ['archiveId'],
          references: { schema: 'public', table: 'erp_invoice_archive', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
