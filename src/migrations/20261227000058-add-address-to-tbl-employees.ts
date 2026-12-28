import { QueryInterface } from 'sequelize';

module.exports = {
  up: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.query(`
      ALTER TABLE "tbl_employees"
      ADD COLUMN IF NOT EXISTS "address" VARCHAR(255);
    `);
  },

  down: async (queryInterface: QueryInterface): Promise<void> => {
    await queryInterface.sequelize.query(`
      ALTER TABLE "tbl_employees"
      DROP COLUMN IF EXISTS "address";
    `);
  }
};
