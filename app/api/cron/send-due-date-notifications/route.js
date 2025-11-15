import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '../../../../lib/firebaseAdmin';
// --- USE THE MODERN MODULAR IMPORT FOR MESSAGING ---
import { getMessaging } from 'firebase-admin/messaging';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  // 1. Secure the endpoint
  const authorization = request.headers.get('authorization');
  if (authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  try {
    const admin = getFirebaseAdmin();
    
    // Verify admin is properly initialized
    if (!admin || !admin.firestore) {
      throw new Error("Firebase Admin not properly initialized");
    }
    
    const db = admin.firestore();

    // 2. Define the wide, 3-day window
    const serverToday = new Date();
    serverToday.setUTCHours(0, 0, 0, 0);
    const serverYesterday = new Date(serverToday);
    serverYesterday.setUTCDate(serverYesterday.getUTCDate() - 1);
    const serverTomorrowEnd = new Date(serverToday);
    serverTomorrowEnd.setUTCDate(serverTomorrowEnd.getUTCDate() + 2);

    console.log(`Querying for tasks in a wide window: ${serverYesterday.toISOString()} to ${serverTomorrowEnd.toISOString()}`);

    // 3. Find all uncompleted tasks, using the correct 'completed' field name
    // NOTE: This query requires a composite index in Firestore:
    // Collection Group: tasks | Fields: completed (Ascending), dueDate (Ascending)
    // If you get a FAILED_PRECONDITION error, Firestore will provide a link to create the index
    const tasksSnapshot = await db.collectionGroup('tasks')
      .where('completed', '==', false) // Using the correct field name
      .where('dueDate', '>=', serverYesterday)
      .where('dueDate', '<', serverTomorrowEnd)
      .orderBy('dueDate', 'asc') 
      .get();

    if (tasksSnapshot.empty) {
      console.log("No tasks found in the 3-day window that match the query.");
      return NextResponse.json({ message: "No tasks found in the 3-day window." });
    }
    console.log(`Found ${tasksSnapshot.size} potential tasks in the wide window.`);

    // 4. Filter in code (correct)
    const tasksDueToday = [];
    const serverTodayDate = serverToday.getUTCDate();
    const serverTodayMonth = serverToday.getUTCMonth();

    tasksSnapshot.forEach(doc => {
      const task = doc.data();
      const dueDate = task.dueDate?.toDate();
      if (dueDate) {
        if (dueDate.getUTCDate() === serverTodayDate && dueDate.getUTCMonth() === serverTodayMonth) {
          tasksDueToday.push({ taskData: task, ref: doc.ref });
        }
      }
    });

    if (tasksDueToday.length === 0) {
      console.log("No tasks are due on the server's current calendar date after filtering.");
      return NextResponse.json({ message: "No tasks due today." });
    }

    // 5. Group by user (correct)
    const tasksByUser = {};
    tasksDueToday.forEach(({ taskData, ref }) => {
      const userId = ref.parent.parent.id;
      if (!tasksByUser[userId]) {
        tasksByUser[userId] = [];
      }
      tasksByUser[userId].push({ taskData, ref });
    });

    // --- USE THE MODERN getMessaging() METHOD ---
    const messaging = getMessaging();
    console.log("Firebase Messaging service initialized successfully.");

    let notificationsSent = 0;
    let notificationsFailed = 0;

    for (const userId in tasksByUser) {
      const userDoc = await db.collection('users').doc(userId).get();
      const tokens = userDoc.data()?.fcmTokens;
      const userTasks = tasksByUser[userId];

      if (tokens && tokens.length > 0) {
        const firstTaskTitle = userTasks[0].taskData.title;
        const notificationBody = `You have ${userTasks.length} task(s) due today, including "${firstTaskTitle}".`;
        
        const message = {
          notification: { title: 'Task Reminder!', body: notificationBody },
          tokens: tokens,
        };

        console.log(`Sending notification to user ${userId} for ${userTasks.length} tasks.`);
        
        try {
          // --- USE sendEachForMulticast (more reliable than sendMulticast) ---
          const response = await messaging.sendEachForMulticast(message);
          console.log(`Successfully sent to ${response.successCount} tokens, failed: ${response.failureCount}`);
          
          // Check for stale/invalid tokens
          if (response.failureCount > 0) {
            const staleTokens = [];
            response.responses.forEach((resp, idx) => {
              if (!resp.success) {
                const errorCode = resp.error?.code;
                console.error(`Failure for token ${tokens[idx]}:`, errorCode);
                
                // Remove invalid tokens
                if (errorCode === 'messaging/registration-token-not-registered' ||
                    errorCode === 'messaging/invalid-registration-token') {
                  staleTokens.push(tokens[idx]);
                }
              }
            });

            // Remove stale tokens from user document
            if (staleTokens.length > 0) {
              console.log(`Removing ${staleTokens.length} stale tokens for user ${userId}`);
              const updatedTokens = tokens.filter(token => !staleTokens.includes(token));
              await db.collection('users').doc(userId).update({ fcmTokens: updatedTokens });
            }
          }
          
          notificationsSent++;
        } catch (sendError) {
          console.error(`Failed to send notification to user ${userId}:`, sendError);
          notificationsFailed++;
        }
      } else {
        console.log(`User ${userId} has no FCM tokens registered.`);
      }
    }
    
    return NextResponse.json({ 
      success: true, 
      message: `Notifications sent to ${notificationsSent} users, failed: ${notificationsFailed}`,
      stats: {
        totalUsers: Object.keys(tasksByUser).length,
        notificationsSent,
        notificationsFailed
      }
    });
  
  } catch (error) {
    console.error('Error in cron job:', error);
    return NextResponse.json({ message: 'Internal Server Error', error: error.message }, { status: 500 });
  }
}