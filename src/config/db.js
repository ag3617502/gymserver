import mongoose from 'mongoose';

// Only fields defined in the schema can be used in query filters.
mongoose.set('strictQuery', true);

export async function connectDB(uri) {
  await mongoose.connect(uri, { autoIndex: true });
  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
