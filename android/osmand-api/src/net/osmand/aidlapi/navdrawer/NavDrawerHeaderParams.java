package net.osmand.aidlapi.navdrawer;

import android.os.Bundle;
import android.os.Parcel;


import net.osmand.aidlapi.AidlParams;

public class NavDrawerHeaderParams extends AidlParams {

	
	private String imageUri;
	
	private String packageName;
	
	private String intent;

	
	public String getImageUri() {
		return imageUri;
	}

	
	public String getPackageName() {
		return packageName;
	}

	
	public String getIntent() {
		return intent;
	}

	public NavDrawerHeaderParams(String imageUri, String packageName,
	                             String intent) {
		this.imageUri = imageUri;
		this.packageName = packageName;
		this.intent = intent;
	}

	public NavDrawerHeaderParams(Parcel in) {
		readFromParcel(in);
	}

	public static final Creator<NavDrawerHeaderParams> CREATOR = new Creator<NavDrawerHeaderParams>() {
		@Override
		public NavDrawerHeaderParams createFromParcel(Parcel in) {
			return new NavDrawerHeaderParams(in);
		}

		@Override
		public NavDrawerHeaderParams[] newArray(int size) {
			return new NavDrawerHeaderParams[size];
		}
	};

	@Override
	protected void readFromBundle(Bundle bundle) {
		imageUri = bundle.getString("imageUri", "");
		packageName = bundle.getString("packageName", "");
		intent = bundle.getString("intent");
	}

	@Override
	public void writeToBundle(Bundle bundle) {
		bundle.putString("imageUri", imageUri);
		bundle.putString("packageName", packageName);
		bundle.putString("intent", intent);
	}
}