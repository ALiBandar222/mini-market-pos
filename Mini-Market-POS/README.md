# Mini Market POS - Technical Documentation

## About This Documentation

This directory contains the complete technical documentation for the POS application.

It covers the application architecture, database design, financial logic, inventory management, hardware integration, testing, backup and recovery, deployment, and development history.

## Documentation Index

| No. | Document | Description |
|---|---|---|
| 01 | Project Overview | Project purpose, technology stack and modules |
| 02 | System Architecture | Application architecture and communication |
| 03 | Database and Data Model | PostgreSQL schema, relationships and constraints |
| 04 | Business Logic and Financial Management | Sales, payments, debt, cash drawer and profitability |
| 05 | Inventory and FIFO Management | Batches, FIFO, expiry, reconciliation and returns |
| 06 | Hardware Integration | Receipt printer and customer display |
| 07 | Testing and Verification | Functional testing and acceptance requirements |
| 08 | Backup and Recovery | Database backup, restoration and rollback |
| 09 | Installation and Deployment | Windows installation and production setup |
| 10 | Development History and Pending Work | Architecture decisions, limitations and future work |

## Documentation Status

All ten technical documents have been created.

The documentation distinguishes between:
- Implemented functionality.
- Previously tested functionality.
- Functionality requiring further verification.
- Known limitations.
- Future improvements.

## Documentation Principles

1. Describe implemented functionality accurately.
2. Do not classify untested features as verified.
3. Preserve important architectural decisions.
4. Document financial and inventory integrity mechanisms.
5. Record known limitations and outstanding work.
6. Never include database passwords or private credentials.
7. Keep operational database backups outside the source repository.

## Maintenance

Update the relevant technical document whenever significant application functionality or architecture changes.

The Markdown documents are the editable technical source.

A consolidated PDF is maintained separately for technical handover and archiving.
