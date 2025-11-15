import admin from 'firebase-admin';

function getFirebaseAdmin() {
  // This is a singleton pattern. It ensures we only initialize the app ONCE
  // per server instance, no matter how many times this function is called.
  if (!admin.apps.length) {
    try {
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
      });
      console.log("Firebase Admin SDK initialized successfully inside getFirebaseAdmin().");
    } catch (error) {
      console.error('Firebase admin initialization error', error);
      throw new Error(`Failed to initialize Firebase Admin: ${error.message}`);
    }
  }
  return admin;
}

// Export the function, not the instance.
export { getFirebaseAdmin };