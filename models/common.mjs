import crypto from 'crypto';
import { DataTypes } from 'sequelize';

export const id = () => ({
  type: DataTypes.STRING(24),
  primaryKey: true,
  defaultValue: () => crypto.randomBytes(12).toString('hex'),
});

export const documentVersion = () => ({
  type: DataTypes.INTEGER,
  allowNull: false,
  defaultValue: 0,
});

export const timestamps = () => ({
  createdAt: { type: DataTypes.DATE(3), allowNull: false },
  updatedAt: { type: DataTypes.DATE(3), allowNull: false },
});

export const jsonField = (name, fallback = []) => ({
  type: DataTypes.TEXT('long'),
  allowNull: false,
  defaultValue: () => JSON.stringify(fallback),
  get() {
    const value = this.getDataValue(name);
    return value == null ? fallback : JSON.parse(value);
  },
  set(value) {
    this.setDataValue(name, JSON.stringify(value ?? fallback));
  },
});
