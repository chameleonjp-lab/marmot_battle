import {Matrix4} from 'three';

// Reuse the bind-space -> world-space affine coefficients across all CPU queries
// of this mesh and pose. Rendering still uses Three's normal skinning path.
export class CoatSkin {
  constructor(mesh){
    this.mesh=mesh;
    this.position=mesh.geometry.attributes.position;
    this.index=mesh.geometry.attributes.skinIndex;
    this.weight=mesh.geometry.attributes.skinWeight;
    this.matrix=new Float64Array(mesh.skeleton.bones.length*12);
    this.left=new Matrix4();
    this.right=new Matrix4();
    this.temp=new Matrix4();
    // The original GLB supplies tightly packed, unnormalised positions
    // and joint weights. Keep the accessor path for other layouts.
    const packed=a=>a.isBufferAttribute&&!a.isInterleavedBufferAttribute&&!a.normalized;
    this.raw=packed(this.position)&&packed(this.weight)&&packed(this.index)&&
      this.position.itemSize===3&&this.weight.itemSize===4&&this.index.itemSize===4
      ?{p:this.position.array,w:this.weight.array,j:this.index.array}:null;
    this.stamp=-1;
  }
  update(stamp){
    if(this.stamp===stamp)return;
    this.stamp=stamp;
    const {mesh,left,right,temp,matrix}=this;
    left.multiplyMatrices(mesh.matrixWorld,mesh.bindMatrixInverse);
    for(let i=0;i<mesh.skeleton.bones.length;i++){
      const bone=mesh.skeleton.bones[i];
      this.right.multiplyMatrices(mesh.skeleton.boneInverses[i],mesh.bindMatrix);
      const e=temp.multiplyMatrices(left,bone.matrixWorld).multiply(right).elements;
      for(let j=0;j<3;j++){
        const k=i*12+j*4;
        matrix[k]=e[j]; matrix[k+1]=e[j+4]; matrix[k+2]=e[j+8]; matrix[k+3]=e[j+12];
      }
    }
  }
  point(i,out,x,y,z,direction=false){
    const {weight,index,matrix,raw}=this;
    let ox=0,oy=0,oz=0;
    if(raw){
      const base=i*4, weights=raw.w, joints=raw.j;
      // Exact same joint order and arithmetic as the accessor path below.
      for(let k=base;k<base+4;k++){
        const w=weights[k];
        if(!w)continue;
        const m=joints[k]*12;
        ox+=w*(x*matrix[m]+y*matrix[m+1]+z*matrix[m+2]+(direction?0:matrix[m+3]));
        oy+=w*(x*matrix[m+4]+y*matrix[m+5]+z*matrix[m+6]+(direction?0:matrix[m+7]));
        oz+=w*(x*matrix[m+8]+y*matrix[m+9]+z*matrix[m+10]+(direction?0:matrix[m+11]));
      }
      return out.set(ox,oy,oz);
    }
    for(let j=0;j<4;j++){
      const w=weight.getComponent(i,j);
      if(!w)continue;
      const m=index.getComponent(i,j)*12;
      ox+=w*(x*matrix[m]+y*matrix[m+1]+z*matrix[m+2]+(direction?0:matrix[m+3]));
      oy+=w*(x*matrix[m+4]+y*matrix[m+5]+z*matrix[m+6]+(direction?0:matrix[m+7]));
      oz+=w*(x*matrix[m+8]+y*matrix[m+9]+z*matrix[m+10]+(direction?0:matrix[m+11]));
    }
    return out.set(ox,oy,oz);
  }
  minZ(indices){
    const raw=this.raw;
    if(!raw){
      let min=Infinity;
      for(const i of indices)min=Math.min(min,this.z(i));
      return min;
    }
    const {p,w,j}=raw, {matrix}=this;
    let min=Infinity;
    for(const i of indices){
      const q=i*3, base=i*4, x=p[q],y=p[q+1],z=p[q+2];
      let value=0;
      for(let k=base;k<base+4;k++){
        const weight=w[k];
        if(!weight)continue;
        const m=j[k]*12+8;
        value+=weight*(x*matrix[m]+y*matrix[m+1]+z*matrix[m+2]+matrix[m+3]);
      }
      min=Math.min(min,value);
    }
    return min;
  }
  z(i){
    const {position,weight,index,matrix,raw}=this;
    if(raw){
      const q=i*3, base=i*4, x=raw.p[q],y=raw.p[q+1],z=raw.p[q+2];
      let value=0;
      for(let k=base;k<base+4;k++){
        const w=raw.w[k];
        if(!w)continue;
        const m=raw.j[k]*12+8;
        value+=w*(x*matrix[m]+y*matrix[m+1]+z*matrix[m+2]+matrix[m+3]);
      }
      return value;
    }
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    let value=0;
    for(let j=0;j<4;j++){
      const w=weight.getComponent(i,j);
      if(!w)continue;
      const m=index.getComponent(i,j)*12+8;
      value+=w*(x*matrix[m]+y*matrix[m+1]+z*matrix[m+2]+matrix[m+3]);
    }
    return value;
  }
}
