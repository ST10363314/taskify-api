import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '../../../lib/firebaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  console.log("--- [GET /api/tasks] Execution Started ---");

  try {
    const admin = getFirebaseAdmin();
    
    // Authentication
    const headersList = request.headers;
    const authorization = headersList.get('authorization');
    if (!authorization || !authorization.startsWith('Bearer ')) {
      console.error("Authorization header missing or invalid.");
      return NextResponse.json({ message: 'Unauthorized: No token provided' }, { status: 401 });
    }
    const idToken = authorization.split('Bearer ')[1];
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const uid = decodedToken.uid;
    console.log(`Token verification successful. UID: ${uid}`);

    // Get filterDate from URL query parameters
    const { searchParams } = new URL(request.url);
    const filterDate = searchParams.get('filterDate'); // e.g., "2025-11-02"

    const db = admin.firestore();
    let query = db.collection('users').doc(uid).collection('tasks');

    // Apply filter if filterDate is provided
    if (filterDate) {
      console.log(`Applying date filter for: ${filterDate}`);
      
      const startDate = new Date(`${filterDate}T00:00:00.000Z`);
      const endDate = new Date(`${filterDate}T23:59:59.999Z`);
      
      query = query
        .where('dueDate', '>=', startDate)
        .where('dueDate', '<=', endDate);
    } else {
      console.log("No date filter applied. Fetching all tasks.");
      // Default behavior: order all tasks by creation date
      query = query.orderBy('createdAt', 'desc');
    }

    const tasksSnapshot = await query.get();
    console.log(`Firestore query completed. Found ${tasksSnapshot.size} tasks.`);
    
    const tasks = [];
    tasksSnapshot.forEach(doc => {
      const data = doc.data();
      const taskObject = {
        ...data,
        id: doc.id,
        isCompleted: data.isCompleted || data.completed || false,
        dueDate: data.dueDate ? data.dueDate.toDate().toISOString() : null,
        createdAt: data.createdAt ? data.createdAt.toDate().toISOString() : null
      };
      tasks.push(taskObject);
    });

    console.log("Data being sent to client:", JSON.stringify(tasks, null, 2));
    return NextResponse.json(tasks, { status: 200 });

  } catch (error)  {
    console.error('--- [CRITICAL ERROR] The API has crashed ---');
    console.error('Full Error Object:', error);
    return NextResponse.json({ message: 'Internal Server Error', error: error.message }, { status: 500 });
  }
}