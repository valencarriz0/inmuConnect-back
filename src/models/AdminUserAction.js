import { DataTypes, literal } from "sequelize";
import sequelize from "../config/database.js";
import User from "./User.js";

const AdminUserAction = sequelize.define("AdminUserAction", {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: literal("gen_random_uuid()") },
  userId: { type: DataTypes.UUID, field: "user_id", allowNull: false },
  adminId: { type: DataTypes.UUID, field: "admin_id", allowNull: false },
  action: { type: DataTypes.TEXT, allowNull: false },
  details: { type: DataTypes.JSONB },
  createdAt: { type: DataTypes.DATE, field: "created_at", defaultValue: literal("CURRENT_TIMESTAMP") },
}, {
  schema: "inmobiliaria",
  tableName: "admin_user_actions",
  timestamps: false,
});

AdminUserAction.belongsTo(User, { as: "admin", foreignKey: "adminId", onDelete: "RESTRICT", onUpdate: "NO ACTION" });

export default AdminUserAction;
